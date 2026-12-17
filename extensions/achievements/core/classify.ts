export type BashTag = "test" | "lint" | "build" | "commit" | "push" | "pr" | "search";

const BASH: ReadonlyArray<[BashTag, RegExp]> = [
	["test", /\b(go test|cargo test|pytest|jest|vitest|phpunit|rspec|node --test|bun test|deno test|(npm|pnpm|yarn)( run)? test|(make|just) test)\b/],
	["lint", /\b(golangci-lint|eslint|biome (check|lint)|ruff( check)?|go vet|cargo clippy|mypy|shellcheck|tsc\b.*--noEmit|(npm|pnpm|yarn) run lint|(make|just) lint)\b/],
	["build", /\b(go build|cargo build|docker build|(npm|pnpm|yarn) run build|(make|just) build)\b/],
	["commit", /\bgit\b[^\n;&|]*\bcommit\b/],
	["push", /\bgit\b[^\n;&|]*\bpush\b/],
	["pr", /\b(gh pr create|glab mr create)\b/],
	["search", /(^|[;&|]\s*)(rg|grep|fd|find|ag)\b/],
];

export function classifyBash(command: string): Set<BashTag> {
	const tags = new Set<BashTag>();
	for (const [tag, re] of BASH) if (re.test(command)) tags.add(tag);
	return tags;
}

export interface PromptTraits {
	slash: boolean;
	words: number;
	polite: boolean;
	caps: boolean;
	question: boolean;
	swear: boolean;
	lead: boolean;
}

export function analyzePrompt(text: string): PromptTraits {
	const t = text.trim();
	const words = t ? t.split(/\s+/).length : 0;
	if (t.startsWith("/")) {
		return { slash: true, words, polite: false, caps: false, question: false, swear: false, lead: false };
	}
	const letters = t.match(/\p{L}/gu)?.length ?? 0;
	const upper = t.match(/\p{Lu}/gu)?.length ?? 0;
	return {
		slash: false,
		words,
		polite: /\b(please|pls|thanks|thank you|thx|cheers)\b/i.test(t),
		caps: letters >= 20 && upper >= letters * 0.8,
		question: t.endsWith("?"),
		swear: /\b(fuck\w*|shit\w*|bullshit|wtf|damn\w*|crap)\b/i.test(t),
		lead: /^(just|quick|quickly|simply|simple|small|tiny)\b/i.test(t),
	};
}

const FAIL = [/^FAIL\b/m, /^--- FAIL/m, /^not ok\b/m, /[#ℹ] fail [1-9]/, /✖/, /\b[1-9]\d* (failed|failing)\b/, /test result: FAILED/];
const PASS = [/^ok\s/m, /^PASS\b/m, /[#ℹ] fail 0\b/, /\b[1-9]\d* passed\b/, /test result: ok/];

// Pi's bash has no pipefail, so a piped command's isError reports only the last stage.
export function outcome(tag: "test" | "lint" | "build", command: string, output: string, isError: boolean): "pass" | "fail" | undefined {
	const tail = output.slice(-8000);
	if (tag === "test") {
		if (FAIL.some((re) => re.test(tail))) return "fail";
		if (PASS.some((re) => re.test(tail))) return "pass";
	}
	if (!/[|;]/.test(command)) return isError ? "fail" : "pass";
	return undefined;
}

export const WEB = ["web_search", "web_fetch", "agent_browser", "agent_browser_web_search"];
export const DELEGATE = ["Agent", "subagent", "task"];
export const ASK = ["ask_user_question", "question", "questionnaire"];
export const MEMORY_WRITE = ["memory_add", "memory_replace"];
export const EDIT = ["edit", "write"];
export const SEARCH_TOOLS = ["grep", "find"];
