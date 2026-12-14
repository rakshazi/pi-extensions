/** Terminal view for both web tools: reads the model-facing record text, imports only siblings so tests load it. */

export type ViewToken =
	| "accent"
	| "dim"
	| "error"
	| "muted"
	| "success"
	| "toolOutput"
	| "toolTitle"
	| "warning";

/** The slice of the Pi theme these renderers use. `PLAIN_STYLE` drops the colors. */
export interface ViewStyle {
	fg(token: ViewToken, text: string): string;
	bold(text: string): string;
	link?(text: string, url: string): string;
}

export const PLAIN_STYLE: ViewStyle = {
	fg: (_token, text) => text,
	bold: (text) => text,
};

export type HitKind = "snippet" | "content" | "content-truncated" | "";

export interface SearchHit {
	title: string;
	url: string;
	published: string;
	kind: HitKind;
	/** Fence lines with the `| ` gutter removed. */
	body: string[];
}

export interface SearchQuery {
	text: string;
	ok: boolean;
	error: string;
	/** The record's own `NOTE:` line, for example `no results for this query.` */
	note: string;
	hits: SearchHit[];
}

export interface SearchView {
	queries: SearchQuery[];
	truncated: boolean;
}

export interface FetchPage {
	url: string;
	/** The display form of a URL the extension refused to request. */
	rawUrl: string;
	ok: boolean;
	title: string;
	chars: number;
	truncated: boolean;
	/** The fallback note, empty for an Exa page. */
	note: string;
	error: string;
	body: string[];
}

export interface FetchView {
	pages: FetchPage[];
	truncated: boolean;
}

export interface SearchArgs {
	query?: string;
	queries?: string[];
	numResults?: number;
	includeContent?: boolean;
	recencyFilter?: unknown;
	domainFilter?: string[];
	category?: string;
}

export interface FetchArgs {
	url?: string;
	urls?: string[];
	maxCharacters?: number;
}

export interface TextOptions {
	style: ViewStyle;
	expanded: boolean;
	isError: boolean;
	/** Pre-styled expand hint, emitted while the row is collapsed. */
	hint?: string;
}

const UNTRUSTED_PREFIX = "[untrusted] ";
const NONE = "(none)";
const CALL_QUERIES = 3;
const ERROR_CHARS = 160;
const URL_CHARS = 72;
const QUERY_CHARS = 80;

function plural(count: number, one: string, many: string): string {
	return count === 1 ? one : many;
}

function clip(text: string, maxChars: number): string {
	return text.length <= maxChars ? text : `${text.slice(0, maxChars - 1)}…`;
}

/** Strip the untrusted marker a one-line field carries, and the `(none)` the extension writes. */
function fieldValue(value: string): string {
	const text = value.startsWith(UNTRUSTED_PREFIX) ? value.slice(UNTRUSTED_PREFIX.length) : value;
	return text === NONE ? "" : text;
}

function bodyLine(line: string): string {
	if (line.startsWith("| ")) return line.slice(2);
	if (line === "|") return "";
	return line;
}

function hitKind(line: string): HitKind {
	const match = /\bkind=([a-z-]+)/.exec(line);
	const kind = match?.[1];
	return kind === "content" || kind === "content-truncated" || kind === "snippet" ? kind : "";
}

function strings(many: unknown, one: unknown): string[] {
	const values = [...(Array.isArray(many) ? many : []), one];
	return values.filter((value): value is string => typeof value === "string" && value.trim() !== "");
}

/** Read `web_search` output back into queries and hits. */
export function parseSearch(text: string): SearchView {
	const view: SearchView = { queries: [], truncated: false };
	let query: SearchQuery | undefined;
	let hit: SearchHit | undefined;
	let fenced = false;
	for (const line of text.split("\n")) {
		if (line.startsWith("SEARCH ") || line.startsWith("NONCE: ")) continue;
		if (line.startsWith("END: ")) break;
		if (line.startsWith("UNTRUSTED_WEB_BEGIN ")) {
			fenced = true;
			if (hit && hit.kind === "") hit.kind = hitKind(line);
			continue;
		}
		if (line.startsWith("UNTRUSTED_WEB_END ")) {
			fenced = false;
			continue;
		}
		if (fenced) {
			if (hit) hit.body.push(bodyLine(line));
			continue;
		}
		if (line.startsWith("NOTE: ")) {
			const value = line.slice(6);
			if (value.includes("output truncated")) view.truncated = true;
			else if (query) query.note = value;
			continue;
		}
		if (line.startsWith("QUERY: ")) {
			query = { text: "", ok: false, error: "", note: "", hits: [] };
			view.queries.push(query);
			hit = undefined;
			continue;
		}
		if (query === undefined) continue;
		if (line.startsWith("QUERY_TEXT: ")) {
			query.text = fieldValue(line.slice(12)).replace(/^\[input\] /, "");
			continue;
		}
		if (line.startsWith("STATUS: ")) {
			query.ok = line === "STATUS: ok";
			continue;
		}
		if (line.startsWith("ERROR: ")) {
			query.error = fieldValue(line.slice(7));
			continue;
		}
		if (line.startsWith("RESULT: ")) {
			hit = { title: "", url: "", published: "", kind: "", body: [] };
			query.hits.push(hit);
			continue;
		}
		if (hit === undefined) continue;
		if (line.startsWith("TITLE: ")) hit.title = fieldValue(line.slice(7));
		else if (line.startsWith("URL: ")) hit.url = fieldValue(line.slice(5));
		else if (line.startsWith("PUBLISHED: ")) hit.published = fieldValue(line.slice(11));
	}
	return view;
}

/** Read `web_fetch` output back into pages. */
export function parseFetch(text: string): FetchView {
	const view: FetchView = { pages: [], truncated: false };
	let page: FetchPage | undefined;
	let fenced = false;
	for (const line of text.split("\n")) {
		if (line.startsWith("FETCH ") || line.startsWith("NONCE: ")) continue;
		if (line.startsWith("END: ")) break;
		if (line.startsWith("UNTRUSTED_WEB_BEGIN ")) {
			fenced = true;
			continue;
		}
		if (line.startsWith("UNTRUSTED_WEB_END ")) {
			fenced = false;
			continue;
		}
		if (fenced) {
			if (page) page.body.push(bodyLine(line));
			continue;
		}
		if (line.startsWith("NOTE: ")) {
			const value = line.slice(6);
			if (value.includes("output truncated")) view.truncated = true;
			else if (page) page.note = value;
			continue;
		}
		if (line.startsWith("PAGE: ")) {
			page = {
				url: "",
				rawUrl: "",
				ok: false,
				title: "",
				chars: 0,
				truncated: false,
				note: "",
				error: "",
				body: [],
			};
			view.pages.push(page);
			continue;
		}
		if (page === undefined) continue;
		if (line.startsWith("URL: ")) {
			const value = line.slice(5);
			if (value.startsWith(UNTRUSTED_PREFIX)) page.rawUrl = fieldValue(value);
			else page.url = value;
			continue;
		}
		if (line.startsWith("STATUS: ")) {
			page.ok = line === "STATUS: ok";
			continue;
		}
		if (line.startsWith("TITLE: ")) page.title = fieldValue(line.slice(7));
		else if (line.startsWith("CHARS: ")) page.chars = Number(line.slice(7)) || 0;
		else if (line.startsWith("TRUNCATED: ")) page.truncated = line === "TRUNCATED: yes";
		else if (line.startsWith("ERROR: ")) page.error = fieldValue(line.slice(7));
	}
	return view;
}

/** The first non-empty line of a result that did not parse, which is a thrown error message. */
export function unparsedText(text: string): string {
	const line = text.split("\n").find((value) => value.trim() !== "") ?? "";
	return clip(line, ERROR_CHARS);
}

/** `example.com/path` for a URL, cut to a readable width. */
export function shortUrl(url: string, maxChars = URL_CHARS): string {
	let text = url;
	try {
		const parsed = new URL(url);
		const path = parsed.pathname === "/" ? "" : parsed.pathname;
		text = `${parsed.hostname.replace(/^www\./, "")}${path}${parsed.search}`;
	} catch {
		text = url.replace(/^https?:\/\//i, "").replace(/\/$/, "");
	}
	return clip(text, maxChars);
}

/** The host of a URL, for the line under a hit title. */
export function hostOf(url: string): string {
	try {
		return new URL(url).hostname.replace(/^www\./, "");
	} catch {
		return url;
	}
}

/** `214 chars`, `1.2k chars`, `20k chars`. */
export function formatChars(count: number): string {
	if (!Number.isFinite(count) || count <= 0) return "0 chars";
	if (count < 1000) return `${count} chars`;
	const thousands = count / 1000;
	return `${thousands < 10 ? thousands.toFixed(1) : Math.round(thousands)}k chars`;
}

/** The fallback note as one short line, for a page a model rewrote. */
export function fallbackLabel(note: string): string {
	const model = /with model ([^;]+?);/.exec(note)?.[1]?.trim() ?? "";
	const head = /HTTP 403/.test(note) ? "local fallback after Exa HTTP 403" : "local fallback";
	return model ? `${head} (${model}), lower trust` : `${head}, lower trust`;
}

export function searchCallText(args: SearchArgs, style: ViewStyle, expanded: boolean): string {
	const queries = strings(args.queries, args.query);
	let text = style.fg("toolTitle", style.bold("web_search"));
	if (queries.length === 0) return `${text} ${style.fg("dim", "(no query)")}`;
	const shown = expanded ? queries : queries.slice(0, CALL_QUERIES);
	const labels = shown.map((query) => style.fg("accent", `"${clip(query, QUERY_CHARS)}"`));
	text += ` ${labels.join(style.fg("muted", " · "))}`;
	if (queries.length > shown.length) text += style.fg("muted", ` +${queries.length - shown.length}`);
	const extras: string[] = [];
	if (typeof args.recencyFilter === "string" && args.recencyFilter) extras.push(`last ${args.recencyFilter}`);
	if (typeof args.numResults === "number") extras.push(`${args.numResults} each`);
	if (args.includeContent === true) extras.push("full text");
	if (typeof args.category === "string" && args.category) extras.push(args.category);
	const filter = Array.isArray(args.domainFilter) ? args.domainFilter : [];
	const domains = filter.filter((value) => typeof value === "string" && value.trim() !== "");
	if (domains.length > 0) extras.push(clip(domains.join(" "), QUERY_CHARS));
	if (extras.length > 0) text += style.fg("muted", ` · ${extras.join(" · ")}`);
	return text;
}

export function fetchCallText(args: FetchArgs, style: ViewStyle, expanded: boolean): string {
	const urls = strings(args.urls, args.url);
	let text = style.fg("toolTitle", style.bold("web_fetch"));
	if (urls.length === 0) return `${text} ${style.fg("dim", "(no url)")}`;
	const shown = expanded ? urls : urls.slice(0, 1);
	text += ` ${shown.map((url) => style.fg("accent", shortUrl(url))).join(style.fg("muted", " · "))}`;
	if (urls.length > shown.length) text += style.fg("muted", ` +${urls.length - shown.length}`);
	if (typeof args.maxCharacters === "number") {
		text += style.fg("muted", ` · ${formatChars(args.maxCharacters)} cap`);
	}
	return text;
}

function hintSuffix(style: ViewStyle, options: TextOptions): string {
	return options.hint ? style.fg("muted", ` (${options.hint})`) : "";
}

function failedLine(style: ViewStyle, error: string, fallback: string, options: TextOptions): string {
	const reason = clip(error || fallback, ERROR_CHARS);
	return `${style.fg("error", `✗ ${reason}`)}${hintSuffix(style, options)}`;
}

export function searchSummaryText(view: SearchView, options: TextOptions): string {
	const { style } = options;
	const hits = view.queries.reduce((sum, query) => sum + query.hits.length, 0);
	const failed = view.queries.filter((query) => !query.ok).length;
	const firstError = view.queries.find((query) => !query.ok)?.error ?? "";
	if (options.isError) return failedLine(style, firstError, "search failed", options);
	const parts = [
		style.fg("success", `✓ ${hits} ${plural(hits, "result", "results")}`),
		style.fg("muted", `${view.queries.length} ${plural(view.queries.length, "query", "queries")}`),
	];
	if (failed > 0) parts.push(style.fg("warning", `${failed} failed`));
	if (view.truncated) parts.push(style.fg("warning", "output truncated"));
	return `${parts.join(style.fg("muted", " · "))}${hintSuffix(style, options)}`;
}

export function fetchSummaryText(view: FetchView, options: TextOptions): string {
	const { style } = options;
	const ok = view.pages.filter((page) => page.ok).length;
	const failed = view.pages.length - ok;
	const chars = view.pages.reduce((sum, page) => sum + (page.ok ? page.chars : 0), 0);
	const fallback = view.pages.filter((page) => page.ok && page.note !== "").length;
	const firstError = view.pages.find((page) => !page.ok)?.error ?? "";
	if (options.isError) return failedLine(style, firstError, "fetch failed", options);
	const parts = [
		style.fg("success", `✓ ${ok} ${plural(ok, "page", "pages")}`),
		style.fg("muted", formatChars(chars)),
	];
	if (fallback > 0) parts.push(style.fg("warning", `${fallback} fallback`));
	if (failed > 0) parts.push(style.fg("warning", `${failed} failed`));
	if (view.truncated) parts.push(style.fg("warning", "output truncated"));
	return `${parts.join(style.fg("muted", " · "))}${hintSuffix(style, options)}`;
}

function hitBlock(hit: SearchHit, index: number, style: ViewStyle): string {
	const titled = hit.title !== "";
	const title = titled ? hit.title : shortUrl(hit.url, QUERY_CHARS) || "(untitled)";
	const linked = style.link && hit.url ? style.link(title, hit.url) : title;
	const heading = style.fg("toolOutput", style.bold(linked));
	const meta: string[] = [];
	if (titled) meta.push(style.fg("muted", hostOf(hit.url)));
	if (hit.published) meta.push(style.fg("muted", hit.published));
	if (hit.kind === "content-truncated") meta.push(style.fg("warning", "truncated"));
	const lines = [`  ${style.fg("dim", `${index}.`)} ${heading}`];
	if (meta.length > 0) lines.push(`     ${meta.join(style.fg("muted", " · "))}`);
	for (const line of hit.body) lines.push(`     ${style.fg("toolOutput", line)}`);
	return lines.join("\n");
}

function queryBlock(query: SearchQuery, index: number, style: ViewStyle): string {
	const quoted = `"${clip(query.text || "(empty)", QUERY_CHARS)}"`;
	const head = [style.fg("dim", `query ${index}`), style.fg("accent", quoted)];
	const count = `${query.hits.length} ${plural(query.hits.length, "result", "results")}`;
	if (query.ok) head.push(style.fg("muted", count));
	else head.push(style.fg("error", "failed"));
	const lines = [head.join(style.fg("muted", " · "))];
	if (!query.ok) {
		lines.push(`  ${style.fg("error", `✗ ${clip(query.error || "request failed", ERROR_CHARS)}`)}`);
		return lines.join("\n");
	}
	if (query.hits.length === 0) {
		lines.push(`  ${style.fg("dim", query.note || "no results")}`);
		return lines.join("\n");
	}
	const blocks = query.hits.map((hit, position) => hitBlock(hit, position + 1, style));
	return [lines.join("\n"), ...blocks].join("\n\n");
}

export function searchResultText(view: SearchView, options: TextOptions): string {
	const summary = searchSummaryText(view, options);
	if (!options.expanded) return summary;
	const blocks = view.queries.map((query, position) => queryBlock(query, position + 1, options.style));
	if (blocks.length === 0) return summary;
	return [summary, ...blocks].join("\n\n");
}

function pageBlock(page: FetchPage, index: number, style: ViewStyle): string {
	const url = page.url || page.rawUrl;
	const titled = page.title !== "";
	const title = titled ? page.title : shortUrl(url, QUERY_CHARS) || "(no url)";
	const linked = page.ok && style.link && page.url ? style.link(title, page.url) : title;
	const lines = [`  ${style.fg("dim", `${index}.`)} ${style.fg("toolOutput", style.bold(linked))}`];
	if (!page.ok) {
		lines.push(`     ${style.fg("error", `✗ ${clip(page.error || "fetch failed", ERROR_CHARS)}`)}`);
		return lines.join("\n");
	}
	const meta: string[] = [];
	if (titled && page.url) meta.push(style.fg("muted", shortUrl(page.url)));
	if (page.chars > 0) meta.push(style.fg("muted", formatChars(page.chars)));
	if (page.truncated) meta.push(style.fg("warning", "truncated"));
	if (meta.length > 0) lines.push(`     ${meta.join(style.fg("muted", " · "))}`);
	if (page.note) lines.push(`     ${style.fg("warning", `⚠ ${fallbackLabel(page.note)}`)}`);
	for (const line of page.body) lines.push(`     ${style.fg("toolOutput", line)}`);
	return lines.join("\n");
}

export function fetchResultText(view: FetchView, options: TextOptions): string {
	const summary = fetchSummaryText(view, options);
	if (!options.expanded) return summary;
	const blocks = view.pages.map((page, position) => pageBlock(page, position + 1, options.style));
	if (blocks.length === 0) return summary;
	return [summary, ...blocks].join("\n\n");
}
