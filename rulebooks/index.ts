import * as os from "node:os";
import * as path from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { loadRulebooks, matchingRulebooks, pathOf, renderRulebooks, type Rulebook } from "./rules.ts";

export const INJECTION_ENTRY_TYPE = "rulebook-injection";
export const RULEBOOK_TOOLS: readonly string[] = ["read", "write", "edit"];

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

export default function rulebooks(pi: ExtensionAPI): void {
	let books: Rulebook[] = [];
	const injected = new Set<string>();

	function reconstruct(ctx: ExtensionContext): void {
		injected.clear();
		const entries = ctx.sessionManager.getBranch();
		const cut = entries.findLastIndex((entry) => entry.type === "compaction");
		let from = 0;
		if (cut !== -1) {
			const firstKeptId = (entries[cut] as { firstKeptEntryId?: string }).firstKeptEntryId;
			const keep = typeof firstKeptId === "string" ? entries.findIndex((entry) => entry.id === firstKeptId) : -1;
			from = keep === -1 ? cut + 1 : keep;
		}
		for (const entry of entries.slice(from)) {
			if (entry.type !== "custom" || entry.customType !== INJECTION_ENTRY_TYPE) continue;
			const rules = (entry.data as { rules?: unknown } | undefined)?.rules;
			if (!Array.isArray(rules)) continue;
			for (const file of rules) if (typeof file === "string") injected.add(file);
		}
	}

	pi.on("session_start", async (_event, ctx) => {
		const loaded = loadRulebooks(resolveRulesDir());
		books = loaded.books;
		if (loaded.error) notify(ctx, `rulebooks: ${loaded.error}`);
		reconstruct(ctx);
	});

	pi.on("session_compact", async (_event, ctx) => {
		reconstruct(ctx);
	});

	pi.on("session_tree", async (_event, ctx) => {
		reconstruct(ctx);
	});

	pi.on("tool_result", async (event, ctx) => {
		try {
			if (event.isError) return;
			if (!RULEBOOK_TOOLS.includes(event.toolName)) return;
			if (books.length === 0) return;
			const filePath = pathOf(event.input);
			if (!filePath) return;
			if (!Array.isArray(event.content)) return;

			const matched = matchingRulebooks(books, filePath).filter((book) => !injected.has(book.file));
			if (matched.length === 0) return;

			for (const book of matched) injected.add(book.file);
			try {
				pi.appendEntry(INJECTION_ENTRY_TYPE, { rules: matched.map((book) => book.file) });
			} catch (error) {
				notify(
					ctx,
					`rulebooks could not record the injection: ${error instanceof Error ? error.message : String(error)}`,
				);
			}

			return {
				content: [
					...event.content,
					{ type: "text" as const, text: renderRulebooks(event.toolName, matched, displayRulesDir()) },
				],
				...(event.structuredContent === undefined ? {} : { structuredContent: event.structuredContent }),
			};
		} catch (error) {
			notify(ctx, `rulebooks failed open: ${error instanceof Error ? error.message : String(error)}`);
			return;
		}
	});
}
