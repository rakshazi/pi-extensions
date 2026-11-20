import * as os from "node:os";
import * as path from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { type AstMatch, loadAstMatch } from "./ast.ts";
import { loadRules, matchingRules, payloadOf, renderReminder, type RepeatMode, type Rule } from "./rules.ts";

export const DEFAULT_REPEAT_MODE: RepeatMode = "after-gap";
export const REPEAT_GAP_TURNS = 10;
export const INJECTION_ENTRY_TYPE = "ttsr-injection";

export function resolveRulesDir(): string {
	const agentDir = process.env.PI_CODING_AGENT_DIR;
	return agentDir ? path.join(agentDir, "rules") : path.join(os.homedir(), ".pi", "agent", "rules");
}

export function displayRulesDir(): string {
	return process.env.PI_CODING_AGENT_DIR ? resolveRulesDir() : "~/.pi/agent/rules";
}

function notify(ctx: unknown, message: string): void {
	try {
		const ui = (ctx as { ui?: { notify?: (text: string, type?: "info" | "warning" | "error") => void } }).ui;
		ui?.notify?.(message, "warning");
	} catch {
		/* no UI, no problem */
	}
}

export default function ttsr(pi: ExtensionAPI): void {
	let rules: Rule[] = [];
	let astMatch: AstMatch | null = null;

	pi.on("session_start", async (_event, ctx) => {
		const loaded = loadRules(resolveRulesDir());
		rules = loaded.rules;
		if (loaded.error) notify(ctx, `ttsr: ${loaded.error}`);
		if (loaded.problems.length > 0) {
			notify(ctx, `ttsr: ${loaded.problems.length} rule problems: ${loaded.problems.join("; ")}`);
		}

		astMatch = await loadAstMatch();
		const astRules = rules.filter((rule) => rule.astConditions.length > 0).length;
		if (!astMatch && astRules > 0) {
			notify(
				ctx,
				`ttsr: ast-grep is not installed, ${astRules} astCondition rules are off. Run npm install --ignore-scripts in ~/.pi/agent/extensions/ttsr`,
			);
		}
	});

	pi.on("tool_result", async (event, ctx) => {
		try {
			if (event.isError) return;
			if (event.toolName !== "write" && event.toolName !== "edit") return;
			if (rules.length === 0) return;
			const payload = payloadOf(event.toolName, event.input);
			if (!payload) return;

			const candidates = matchingRules(rules, event.toolName, payload.path, payload.text, astMatch, payload.parts);
			if (candidates.length === 0) return;

			// the branch is the only clock and the only ledger, so resume, fork and /tree need no replay
			let now = 0;
			const lastAt = new Map<string, number>();
			for (const entry of ctx.sessionManager.getBranch()) {
				if (entry.type === "message") {
					if (entry.message.role === "assistant") now++;
					continue;
				}
				if (entry.type !== "custom" || entry.customType !== INJECTION_ENTRY_TYPE) continue;
				const data = entry.data as { rules?: unknown; at?: unknown } | undefined;
				if (!Array.isArray(data?.rules) || typeof data.at !== "number") continue;
				for (const file of data.rules) if (typeof file === "string") lastAt.set(file, data.at);
			}

			const matched = candidates.filter((rule) => {
				const at = lastAt.get(rule.file);
				if (at === undefined) return true;
				const mode = rule.repeatMode ?? DEFAULT_REPEAT_MODE;
				if (mode === "once") return false;
				return now - at >= (mode === "always" ? 1 : REPEAT_GAP_TURNS);
			});
			if (matched.length === 0) return;

			try {
				pi.appendEntry(INJECTION_ENTRY_TYPE, { rules: matched.map((rule) => rule.file), at: now });
			} catch (error) {
				notify(ctx, `ttsr could not record the injection: ${error instanceof Error ? error.message : String(error)}`);
			}

			return {
				content: [
					...event.content,
					{ type: "text" as const, text: renderReminder(event.toolName, matched, displayRulesDir()) },
				],
				// Pi drops structuredContent from the result unless it comes back with the content
				...(event.structuredContent === undefined ? {} : { structuredContent: event.structuredContent }),
			};
		} catch (error) {
			notify(ctx, `ttsr failed open: ${error instanceof Error ? error.message : String(error)}`);
			return;
		}
	});
}
