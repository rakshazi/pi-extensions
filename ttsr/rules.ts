import * as fs from "node:fs";
import * as path from "node:path";
import type { AstMatch } from "./ast.ts";
import { compilePathGlob, isLikelyFileGlob } from "./glob.ts";

export interface RuleScope {
	tool: string; // lowercased tool name, or "*" for any tool
	glob?: RegExp; // path gate compiled from tool:<name>(<glob>)
}

export type RepeatMode = "once" | "after-gap" | "always";

const REPEAT_MODES: readonly string[] = ["once", "after-gap", "always"];

export interface Rule {
	file: string; // basename, for example "no-fatal.md"
	description: string;
	repeatMode?: RepeatMode; // absent means the extension default
	scopes: RuleScope[]; // empty array means any tool, any path
	globs: RegExp[]; // rule-level gate from `globs:`; empty means no gate
	conditions: RegExp[]; // regex triggers, any match fires
	astConditions: string[]; // ast-grep patterns, any match fires; a rule has at least one trigger of either kind
}

export interface LoadedRules {
	rules: Rule[];
	skipped: string[]; // every file that did not load
	problems: string[]; // files that meant to be a rule and are broken
	error?: string;
}

const TRIGGER_KEYS = ["condition", "ttsr_trigger", "ttsrTrigger", "astCondition", "question"] as const;

/** Payload text beyond this many characters is never scanned, which bounds the cost of a rule regex. */
export const MAX_SCAN_CHARS = 65536;

/** Every part is parsed once per AST rule, so the count of parts is bounded as well as their size. */
export const MAX_AST_PARTS = 64;

export function unquote(value: string): string {
	const trimmed = value.trim();
	if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
		return trimmed.slice(1, -1).replaceAll("''", "'");
	}
	if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
		return trimmed
			.slice(1, -1)
			.replace(/\\(["\\])/g, "$1")
			.replace(/\\n/g, "\n")
			.replace(/\\t/g, "\t");
	}
	return trimmed;
}

/** Cuts a trailing YAML comment: a `#` outside quotes, at the start of the line or after whitespace. */
function stripComment(line: string): string {
	let quote = "";
	for (let i = 0; i < line.length; i++) {
		const char = line[i];
		if (quote === "'") {
			if (char !== "'") continue;
			if (line[i + 1] === "'") i++;
			else quote = "";
			continue;
		}
		if (quote === '"') {
			if (char === "\\") i++;
			else if (char === '"') quote = "";
			continue;
		}
		if (char === "'" || char === '"') {
			quote = char;
			continue;
		}
		if (char === "#" && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
	}
	return line;
}

/** Splits the inside of a one-line YAML sequence on its top-level commas, quotes respected. */
function splitFlowItems(body: string): string[] {
	const items: string[] = [];
	let current = "";
	let quote = "";
	for (let i = 0; i < body.length; i++) {
		const char = body[i];
		if (quote !== "") {
			current += char;
			if (quote === '"' && char === "\\") {
				current += body[i + 1] ?? "";
				i++;
				continue;
			}
			if (char !== quote) continue;
			if (quote === "'" && body[i + 1] === "'") {
				current += "'";
				i++;
				continue;
			}
			quote = "";
			continue;
		}
		if (char === "'" || char === '"') {
			quote = char;
			current += char;
			continue;
		}
		if (char === ",") {
			items.push(current);
			current = "";
			continue;
		}
		current += char;
	}
	items.push(current);
	return items.map((item) => item.trim()).filter((item) => item.length > 0);
}

/** Reads one value: a one-line sequence such as `[a, b]`, or a scalar, quotes stripped either way. */
function parseValue(value: string): string | string[] {
	const trimmed = value.trim();
	if (trimmed.length >= 2 && trimmed.startsWith("[") && trimmed.endsWith("]")) {
		return splitFlowItems(trimmed.slice(1, -1)).map(unquote);
	}
	return unquote(trimmed);
}

export function parseFrontmatter(text: string): Record<string, string | string[]> | null {
	const lines = text.split(/\r?\n/);
	if (lines[0]?.trim() !== "---") return null;
	let end = -1;
	for (let i = 1; i < lines.length; i++) {
		if (lines[i].trim() === "---") {
			end = i;
			break;
		}
	}
	if (end === -1) return null;

	const out: Record<string, string | string[]> = {};
	let listKey: string | null = null;
	for (const raw of lines.slice(1, end)) {
		const line = stripComment(raw).replace(/\s+$/, "");
		if (!line.trim()) continue;
		const item = /^\s*-\s+(.*)$/.exec(line);
		if (item && listKey) {
			const value = unquote(item[1]);
			const previous = out[listKey];
			out[listKey] = Array.isArray(previous) ? [...previous, value] : [value];
			continue;
		}
		const pair = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
		if (!pair) continue;
		// omp reads kebab-case keys as camelCase, so `repeat-mode` is `repeatMode`
		const key = pair[1].replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
		if (pair[2].trim() === "") {
			// a bare key is YAML null: it only becomes a list once an item follows
			listKey = key;
			delete out[key];
			continue;
		}
		listKey = null;
		out[key] = parseValue(pair[2]);
	}
	return out;
}

function asList(value: string | string[] | undefined): string[] {
	if (value === undefined) return [];
	return Array.isArray(value) ? value : [value];
}

export function compileCondition(source: string): RegExp | null {
	let pattern = source;
	let flags = "";
	const inline = /^\(\?([A-Za-z]+)\)/.exec(pattern);
	if (inline) {
		for (const letter of inline[1]) {
			if (letter === "i" || letter === "m" || letter === "s") flags += letter;
		}
		pattern = pattern.slice(inline[0].length);
	}
	try {
		return new RegExp(pattern, flags);
	} catch {
		return null;
	}
}

function splitScopeTokens(value: string): string[] {
	const tokens: string[] = [];
	let current = "";
	let depth = 0;
	for (const char of value) {
		if (char === "(") depth++;
		if (char === ")") depth = Math.max(0, depth - 1);
		if (char === "," && depth === 0) {
			tokens.push(current);
			current = "";
			continue;
		}
		current += char;
	}
	tokens.push(current);
	return tokens.map((token) => token.trim()).filter(Boolean);
}

function parseScopeToken(token: string): RuleScope | null {
	const match = /^(tool|toolcall)(?::([A-Za-z0-9_-]+))?(?:\((.*)\))?$/.exec(token);
	if (!match) return null;
	const tool = match[2] ? match[2].toLowerCase() : "*";
	return match[3] ? { tool, glob: compilePathGlob(match[3]) } : { tool };
}

export function parseRule(file: string, text: string, problems?: string[]): Rule | null {
	const front = parseFrontmatter(text);
	if (!front) return null;
	if (asList(front.enabled)[0]?.toLowerCase() === "false") return null;

	// a file with no trigger key never meant to be a ttsr rule, so it has nothing to report
	const declaresTrigger = TRIGGER_KEYS.some((key) => front[key] !== undefined);
	const report = (reason: string): void => {
		if (declaresTrigger) problems?.push(`${file}: ${reason}`);
	};

	// omp fires a rule that has no description, so the file stem stands in for the note line
	const description = asList(front.description)[0]?.trim() || file.replace(/\.md$/, "");

	const conditions: RegExp[] = [];
	const inferredScopes: RuleScope[] = [];
	const seen = new Set<string>();
	let rejected = 0;
	for (const raw of asList(front.condition ?? front.ttsr_trigger ?? front.ttsrTrigger)) {
		// omp trims tokens and drops empty ones; an empty regex would match every write
		const source = raw.trim();
		if (!source || seen.has(source)) continue;
		seen.add(source);
		if (isLikelyFileGlob(source)) {
			const glob = compilePathGlob(source);
			inferredScopes.push({ tool: "edit", glob }, { tool: "write", glob });
			continue;
		}
		const condition = compileCondition(source);
		if (condition) {
			conditions.push(condition);
			continue;
		}
		rejected++;
		report(`condition ${JSON.stringify(source)} does not compile`);
	}
	if (conditions.length === 0 && inferredScopes.length > 0) conditions.push(/.*/);
	const astConditions = [...new Set(asList(front.astCondition).map((pattern) => pattern.trim()))].filter(Boolean);
	if (conditions.length === 0 && astConditions.length === 0) {
		const judged = typeof front.question === "string" && front.question.trim().length > 0;
		if (judged) report("a question-only rule needs omp's judge model and cannot run here");
		else if (rejected === 0) report("no usable condition");
		return null;
	}

	const scopes: RuleScope[] = [];
	for (const token of asList(front.scope).flatMap(splitScopeTokens)) {
		const scope = parseScopeToken(token);
		if (scope) scopes.push(scope);
	}
	if (front.scope !== undefined && scopes.length === 0) {
		report("scope has no usable tool token");
		return null;
	}

	const repeatMode = asList(front.repeatMode)[0];
	return {
		file,
		description,
		...(REPEAT_MODES.includes(repeatMode) ? { repeatMode: repeatMode as RepeatMode } : {}),
		scopes: [...scopes, ...inferredScopes],
		globs: asList(front.globs).map(compilePathGlob),
		conditions,
		astConditions,
	};
}

export function loadRules(dir: string): LoadedRules {
	let names: string[];
	try {
		names = fs
			.readdirSync(dir)
			.filter((name) => name.endsWith(".md"))
			.sort();
	} catch {
		return { rules: [], skipped: [], problems: [], error: `cannot read rules directory ${dir}` };
	}

	const rules: Rule[] = [];
	const skipped: string[] = [];
	const problems: string[] = [];
	for (const name of names) {
		let text: string;
		try {
			text = fs.readFileSync(path.join(dir, name), "utf8");
		} catch {
			skipped.push(`${name}: unreadable`);
			problems.push(`${name}: unreadable`);
			continue;
		}
		let rule: Rule | null;
		try {
			rule = parseRule(name, text, problems);
		} catch {
			skipped.push(`${name}: unparseable`);
			problems.push(`${name}: unparseable`);
			continue;
		}
		if (rule) rules.push(rule);
		else skipped.push(`${name}: not a ttsr rule (disabled, or no condition or usable scope)`);
	}
	return { rules, skipped, problems };
}

export interface Payload {
	path: string;
	text: string; // everything that landed, joined: what the regex conditions scan
	parts: string[]; // the same text one edit at a time: what the AST conditions parse
}

export function payloadOf(toolName: string, input: Record<string, unknown>): Payload | null {
	const filePath = typeof input.path === "string" ? input.path.trim() : "";
	if (!filePath) return null;
	if (toolName === "write") {
		const content = typeof input.content === "string" ? input.content : "";
		return { path: filePath, text: content, parts: [content] };
	}
	if (toolName !== "edit") return null;
	const edits = input.edits;
	if (!Array.isArray(edits)) return null;
	const rows: string[] = [];
	for (const edit of edits) {
		const next = (edit as { newText?: unknown } | null)?.newText;
		if (typeof next === "string" && next) rows.push(next);
	}
	return { path: filePath, text: rows.join("\n"), parts: rows };
}

export function matchingRules(
	rules: Rule[],
	toolName: string,
	filePath: string,
	text: string,
	astMatch?: AstMatch | null,
	parts: string[] = [text],
): Rule[] {
	const normalized = filePath.replaceAll("\\", "/");
	const tool = toolName.toLowerCase();
	const scanned = text.length > MAX_SCAN_CHARS ? text.slice(0, MAX_SCAN_CHARS) : text;

	// each edit is parsed alone: two edits glued together can form a statement neither of them wrote
	const astSources: string[] = [];
	let budget = MAX_SCAN_CHARS;
	for (const part of parts) {
		if (budget <= 0 || astSources.length === MAX_AST_PARTS) break;
		const piece = part.slice(0, budget);
		budget -= piece.length;
		astSources.push(piece);
	}
	return rules.filter((rule) => {
		const scopeOk =
			rule.scopes.length === 0 ||
			rule.scopes.some(
				(scope) => (scope.tool === "*" || scope.tool === tool) && (!scope.glob || scope.glob.test(normalized)),
			);
		if (!scopeOk) return false;
		if (rule.globs.length > 0 && !rule.globs.some((glob) => glob.test(normalized))) return false;
		const regexHit = rule.conditions.some((condition) => {
			condition.lastIndex = 0;
			return condition.test(scanned);
		});
		if (regexHit) return true;
		if (rule.astConditions.length === 0 || !astMatch) return false;
		return astSources.some((source) => astMatch(normalized, source, rule.astConditions));
	});
}

export function renderReminder(toolName: string, rules: Rule[], displayDir: string): string {
	const count = rules.length === 1 ? "1 rule" : `${rules.length} rules`;
	const rows = rules.map(
		(rule) =>
			`- ${rule.file}: ${rule.description}\n  Read the full rule, with explanation and examples, at ${displayDir}/${rule.file}`,
	);
	const head = `TTSR rule reminder for the ${toolName} above: the content matched ${count}. The change was applied and nothing was blocked. Check it against the rule and fix a real violation in a follow-up edit.`;
	return ["<rule-reminder>", head, ...rows, "</rule-reminder>"].join("\n");
}
