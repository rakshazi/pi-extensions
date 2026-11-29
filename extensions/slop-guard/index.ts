import { isToolCallEventType, type ExtensionAPI } from "@earendil-works/pi-coding-agent";

// Write-time slop gate: blocks banned literals and contrast-negation from landing in files.

// En/en-dash and AI-family tell words: one hit is already the tell.
const LITERAL_PATTERNS: Array<[string, RegExp]> = [
	["en/em-dash", /[\u2013\u2014]/],
	["load-bearing", /load[\s-]bearing/i],
	["delve", /\bdelve/i],
	["tapestry", /\btapestry/i],
	["nestled", /\bnestled/i],
	["you're absolutely right", /you.?re absolutely right/i],
];

// Contrast reframe ("A, not B" and friends); the comma keeps plain "do not" out.
const NEG_PATTERNS: Array<[string, RegExp]> = [
	[", not", /,\s+not\s/],
	["not just/only/merely", /\bnot (just|only|merely)\b/i],
	["it's not X, it's Y", /it.?s not\b[^,\n]{1,60},\s*it.?s\b/i],
	[", а не", /,\s*а не\s/i],
];

// Generated/vendored/lock files, and this file itself (its regexes are the subject).
const SKIP_FILE: RegExp[] = [
	/(?:^|\/)node_modules\//,
	/(?:^|\/)vendor\//,
	/(?:^|\/)mocks\//,
	/(?:^|\/)automock\//,
	/\.pb\.go$/,
	/\/docs\/docs\.go$/,
	/\/docs\/swagger\./,
	/\.lock$/,
	/-lock\.json$/,
	/\/go\.sum$/,
	/\/pnpm-lock\.yaml$/,
	/(?:^|\/)(?:pi-)?extensions\/(?:\.repo\/extensions\/)?slop-guard\/index\.(?:ts|js)$/,
];

// Diagnostics must never turn a fail-open catch into a fail-closed throw.
function note(ctx: { ui: { notify: (message: string, type?: "info" | "warning" | "error") => void } }, message: string): void {
	try {
		ctx.ui.notify(message, "warning");
	} catch {
		/* no UI, no problem */
	}
}

type Extracted = { paths: string[]; content: string[] };

// Content introduced by a Pi write/edit call; only landed strings are checked.
function extract(event: {
	toolName: "write" | "edit";
	input: { path?: string; content?: string; edits?: Array<{ oldText?: string; newText?: string }> };
}): Extracted {
	const path = typeof event.input.path === "string" ? event.input.path : "";
	if (!path) return { paths: [], content: [] };
	if (event.toolName === "write") {
		const content = event.input.content;
		return { paths: [path], content: typeof content === "string" && content ? [content] : [] };
	}
	const rows: string[] = [];
	for (const edit of Array.isArray(event.input.edits) ? event.input.edits : []) {
		if (edit && typeof edit.newText === "string" && edit.newText) rows.push(edit.newText);
	}
	return { paths: [path], content: rows };
}

// Lines with matched snippets: `[n] line ... [match]`
function matchedLines(text: string, patterns: Array<[string, RegExp]>): string {
	const hits: string[] = [];
	const lines = text.split("\n");
	for (let i = 0; i < lines.length; i++) {
		const snips: string[] = [];
		for (const [name, re] of patterns) {
			const m = re.exec(lines[i]);
			if (m) snips.push(`"${name}" -> "${m[0].trim()}"`);
		}
		if (snips.length) hits.push(`[${i + 1}] ${lines[i]}\n    matched: ${snips.join("; ")}`);
	}
	return hits.join("\n");
}

export default function slopGuard(pi: ExtensionAPI): void {
	pi.on("tool_call", async (event, ctx) => {
		let toolName: "write" | "edit" = "write";
		try {
			let extracted: Extracted;
			if (isToolCallEventType("write", event)) {
				extracted = extract(event);
			} else if (isToolCallEventType("edit", event)) {
				toolName = "edit";
				extracted = extract(event);
			} else {
				return;
			}

			const { paths, content } = extracted;
			const filePaths = paths.filter((p) => !SKIP_FILE.some((re) => re.test(p)));
			if (filePaths.length === 0) return;
			const target = filePaths[0];
			const body = content.join("\n");
			const issues: string[] = [];
			if (LITERAL_PATTERNS.some(([, re]) => re.test(body))) {
				issues.push(`1. banned literal, per-pattern matches:\n${matchedLines(body, LITERAL_PATTERNS)}`);
			}
			if (NEG_PATTERNS.some(([, re]) => re.test(body))) {
				issues.push(
					`2. contrast-negation: say what the thing IS and drop the "not B", per-pattern matches:\n${matchedLines(body, NEG_PATTERNS)}`,
				);
			}
			if (issues.length === 0) return;

			return {
				block: true,
				reason: `slop-guard blocked ${toolName} on ${target}: ${issues.length} violation(s), nothing was written. Fix all of the below and re-issue.\n${issues.join("\n")}`,
			};
		} catch (err) {
			note(ctx, `slop-guard failed open (write allowed): ${err instanceof Error ? err.message : String(err)}`);
			return undefined;
		}
	});
}
