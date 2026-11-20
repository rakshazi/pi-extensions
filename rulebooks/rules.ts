import * as fs from "node:fs";
import * as path from "node:path";

export interface Rulebook {
	file: string; // basename, for example "style.md"
	description: string; // frontmatter description, or the file stem when it is absent
	globs: RegExp[]; // never empty
	body: string; // markdown after the closing "---", trimmed as a whole
}

export interface LoadedRulebooks {
	books: Rulebook[];
	skipped: string[];
	error?: string;
}

/** Stands in for a path glob too large to compile: it matches nothing, so the rule stays inert. */
const NEVER_MATCHES = /(?!)/;

/** The glob of an alwaysApply rulebook: every path matches. */
const EVERY_PATH = /^/;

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

export function splitFrontmatter(text: string): { front: Record<string, string | string[]>; body: string } | null {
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

	const front: Record<string, string | string[]> = {};
	let listKey: string | null = null;
	for (const raw of lines.slice(1, end)) {
		const line = stripComment(raw).replace(/\s+$/, "");
		if (!line.trim()) continue;
		const item = /^\s*-\s+(.*)$/.exec(line);
		if (item && listKey) {
			const value = unquote(item[1]);
			const previous = front[listKey];
			front[listKey] = Array.isArray(previous) ? [...previous, value] : [value];
			continue;
		}
		const pair = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
		if (!pair) continue;
		// omp reads kebab-case keys as camelCase, so `always-apply` is `alwaysApply`
		const key = pair[1].replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
		if (pair[2].trim() === "") {
			// a bare key is YAML null: it only becomes a list once an item follows
			listKey = key;
			delete front[key];
			continue;
		}
		listKey = null;
		front[key] = parseValue(pair[2]);
	}
	return { front, body: lines.slice(end + 1).join("\n") };
}

function asList(value: string | string[] | undefined): string[] {
	if (value === undefined) return [];
	return Array.isArray(value) ? value : [value];
}

function hasText(value: string | string[] | undefined): boolean {
	return asList(value).some((item) => item.trim().length > 0);
}

export function compilePathGlob(glob: string): RegExp {
	const normalized = glob.replaceAll("\\", "/").replace(/^\.\//, "");
	try {
		return new RegExp(`^(?:.*/)?${compileGlobBody(normalized)}$`);
	} catch {
		return NEVER_MATCHES;
	}
}

/** Index of the `}` closing the `{` at `start`, or -1 when the brace never closes. */
function closingBrace(glob: string, start: number): number {
	let depth = 0;
	for (let i = start; i < glob.length; i++) {
		if (glob[i] === "{") depth++;
		else if (glob[i] === "}") {
			depth--;
			if (depth === 0) return i;
		}
	}
	return -1;
}

/** Splits a brace body on its top-level commas, so `{a,{b,c}}` keeps the nested pair together. */
function splitAlternatives(body: string): string[] {
	const parts: string[] = [];
	let current = "";
	let depth = 0;
	for (const char of body) {
		if (char === "{") depth++;
		if (char === "}") depth = Math.max(0, depth - 1);
		if (char === "," && depth === 0) {
			parts.push(current);
			current = "";
			continue;
		}
		current += char;
	}
	parts.push(current);
	return parts;
}

/** Compiles the path part of a glob, with `*`, `**`, `?` and `{a,b}` alternation. */
function compileGlobBody(glob: string): string {
	let body = "";
	for (let i = 0; i < glob.length; i++) {
		const char = glob[i];
		if (char === "{") {
			const close = closingBrace(glob, i);
			if (close !== -1) {
				const inner = glob.slice(i + 1, close);
				const alternatives = splitAlternatives(inner);
				body +=
					alternatives.length > 1
						? `(?:${alternatives.map((alternative) => compileGlobBody(alternative)).join("|")})`
						: `\\{${compileGlobBody(inner)}\\\}`;
				i = close;
				continue;
			}
			body += "\\{";
			continue;
		}
		if (char === "*") {
			if (glob[i + 1] === "*") {
				const atSegmentStart = i === 0 || glob[i - 1] === "/";
				if (atSegmentStart && glob[i + 2] === "/") {
					body += "(?:.*/)?";
					i += 2;
				} else if (atSegmentStart) {
					body += ".*";
					i++;
				} else {
					body += "[^/]*";
					i++;
				}
				continue;
			}
			body += "[^/]*";
			continue;
		}
		if (char === "?") {
			body += "[^/]";
			continue;
		}
		body += char.replace(/[.+^${}()|[\]\\]/g, "\\$&");
	}
	return body;
}

export function parseRulebook(file: string, text: string): Rulebook | null {
	const split = splitFrontmatter(text);
	if (!split) return null;
	const { front, body } = split;
	if (asList(front.enabled)[0]?.toLowerCase() === "false") return null;

	// omp's split: any trigger makes the file a TTSR rule, which the ttsr extension owns
	const isTtsrRule =
		hasText(front.condition ?? front.ttsr_trigger ?? front.ttsrTrigger) ||
		hasText(front.astCondition) ||
		(typeof front.question === "string" && hasText(front.question));
	if (isTtsrRule) return null;

	// omp puts an alwaysApply rule in every prompt and ignores its globs; here it rides the first file touched
	const always = asList(front.alwaysApply)[0]?.toLowerCase() === "true";
	const globs = asList(front.globs)
		.map((glob) => glob.trim())
		.filter(Boolean);
	if (!always && globs.length === 0) return null;

	const trimmed = body.trim();
	if (!trimmed) return null;

	const description = asList(front.description)[0]?.trim() || file.replace(/\.md$/, "");
	return { file, description, globs: always ? [EVERY_PATH] : globs.map(compilePathGlob), body: trimmed };
}

export function loadRulebooks(dir: string): LoadedRulebooks {
	let names: string[];
	try {
		names = fs
			.readdirSync(dir)
			.filter((name) => name.endsWith(".md"))
			.sort();
	} catch {
		return { books: [], skipped: [], error: `cannot read rules directory ${dir}` };
	}

	const books: Rulebook[] = [];
	const skipped: string[] = [];
	for (const name of names) {
		let text: string;
		try {
			text = fs.readFileSync(path.join(dir, name), "utf8");
		} catch {
			skipped.push(`${name}: unreadable`);
			continue;
		}
		let book: Rulebook | null;
		try {
			book = parseRulebook(name, text);
		} catch {
			skipped.push(`${name}: unparseable`);
			continue;
		}
		if (book) books.push(book);
		else skipped.push(`${name}: not a rulebook (disabled, a TTSR rule, or missing a body or both globs and alwaysApply)`);
	}
	return { books, skipped };
}

export function matchingRulebooks(books: Rulebook[], filePath: string): Rulebook[] {
	const normalized = filePath.replaceAll("\\", "/");
	return books.filter((book) => book.globs.some((glob) => glob.test(normalized)));
}

export function pathOf(input: Record<string, unknown>): string | null {
	const filePath = typeof input.path === "string" ? input.path.trim() : "";
	return filePath || null;
}

export function renderRulebooks(toolName: string, books: Rulebook[], displayDir: string): string {
	const count = books.length === 1 ? "1 rulebook" : `${books.length} rulebooks`;
	const head = `The ${toolName} above touched a path covered by ${count}. The full text follows and is not repeated this session.`;
	const rows = books.map((book) => `<rulebook path="${displayDir}/${book.file}">\n${book.body}\n</rulebook>`);
	return ["<rulebook-reminder>", head, ...rows, "</rulebook-reminder>"].join("\n");
}
