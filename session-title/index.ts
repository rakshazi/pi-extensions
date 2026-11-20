import * as fs from "node:fs";
import * as path from "node:path";
import {
	type ExtensionAPI,
	type ExtensionContext,
	getAgentDir,
	parseSkillBlock,
	SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { parseTitle, resolveConfig, TITLE_GRAMMAR, titleInput } from "./title.ts";

const TIMEOUT_MS = 30_000;
const MAX_TOKENS = 64;
const PROMPT_FILE = path.join(import.meta.dirname, "TITLE_SYSTEM.md");

export default function sessionTitle(pi: ExtensionAPI): void {
	let generation = 0;
	let busy = false;
	let warned = false;

	async function generate(ctx: ExtensionContext, prompt: string): Promise<string | undefined> {
		const config = resolveConfig(SettingsManager.create(ctx.cwd, getAgentDir()).getGlobalSettings());
		if (config === undefined) return undefined;
		if (typeof config === "string") throw new Error(config);
		const model = ctx.modelRegistry.find(config.provider, config.modelId);
		if (!model) throw new Error(`model ${config.provider}/${config.modelId} is not in the registry`);

		const skill = parseSkillBlock(prompt);
		const input = skill
			? titleInput({
					skill: skill.name,
					description: pi.getCommands().find((command) => command.name === `skill:${skill.name}`)?.description,
					text: skill.userMessage,
				})
			: titleInput({ text: prompt });
		if (!input) return undefined;

		const reply = await ctx.modelRegistry
			.streamSimple(
				model,
				{
					systemPrompt: fs.readFileSync(PROMPT_FILE, "utf8"),
					messages: [{ role: "user", content: [{ type: "text", text: input }], timestamp: Date.now() }],
				},
				{
					signal: AbortSignal.timeout(TIMEOUT_MS),
					maxTokens: MAX_TOKENS,
					...(config.grammar ? { samplingParams: { grammar: TITLE_GRAMMAR } } : {}),
				},
			)
			.result();
		if (reply.stopReason === "error" || reply.stopReason === "aborted") {
			throw new Error(reply.errorMessage ?? reply.stopReason);
		}
		return parseTitle(reply.content.map((block) => (block.type === "text" ? block.text : "")).join(""));
	}

	pi.on("session_start", () => {
		generation++;
		busy = false;
		warned = false;
	});

	// One attempt per prompt until a title lands; a name from anywhere else is left alone.
	pi.on("before_agent_start", (event, ctx) => {
		if (ctx.mode !== "tui" || event.messageType !== "user" || busy || pi.getSessionName()) return;
		busy = true;
		const run = generation;
		void generate(ctx, event.prompt)
			.then((title) => {
				if (title && run === generation && !pi.getSessionName()) pi.setSessionName(title);
			})
			.catch((error: unknown) => {
				if (run !== generation || warned) return;
				warned = true;
				ctx.ui.notify(`session-title: ${error instanceof Error ? error.message : String(error)}`, "warning");
			})
			.finally(() => {
				if (run === generation) busy = false;
			});
	});
}
