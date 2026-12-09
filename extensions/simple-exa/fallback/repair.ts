import { readFileSync } from "node:fs";
import { join } from "node:path";

import * as cheerio from "cheerio";
import TurndownService from "turndown";
import { gfm } from "turndown-plugin-gfm";

import { escapeHtml, htmlToText, stripControl } from "./text.ts";

export const LLM_CHUNK_CHARS = 2_600;
export const MAX_MODEL_CHUNK_CHARS = 6_000;
export const MODEL_TIMEOUT_MS = 120_000;
export const MODEL_MAX_TOKENS = 3_000;
export const MAX_CHUNKS_PARALLEL = 2;

export interface RepairModel {
	label: string;
	complete(system: string, user: string, options: { signal: AbortSignal; maxTokens: number }): Promise<string>;
}

export interface Limiter {
	run<T>(task: () => Promise<T>): Promise<T>;
}

export function createLimiter(parallel: number): Limiter {
	const limit = Math.max(1, Math.floor(parallel));
	let active = 0;
	const waiting: (() => void)[] = [];
	return {
		async run<T>(task: () => Promise<T>): Promise<T> {
			if (active >= limit) {
				const { promise, resolve } = Promise.withResolvers<void>();
				waiting.push(resolve);
				await promise;
			}
			active += 1;
			try {
				return await task();
			} finally {
				active -= 1;
				waiting.shift()?.();
			}
		},
	};
}

export interface ConvertStats {
	llmChunks: number;
	fallbackChunks: number;
	chunks: number;
	fallbackReasons: Record<string, number>;
}

export interface RepairRunnerOptions {
	model: RepairModel;
	signal?: AbortSignal;
	limiter?: Limiter;
}

const DEFANG_PATTERNS: RegExp[] = [
	/UNTRUSTED_(?:WEB|TEXT)_(?:BEGIN|END)/gi,
	/<\/?(?:html_to_convert|markdown_to_repair)\b[^>]*>/gi,
	/<\|[^|>]{0,40}\|>/g,
	/\[\/?INST\]/gi,
	/\b(?:system|assistant|user|human|developer|tool|prompt|directive|instructions?)\b["']?[ \t]*:/gi,
	/\b(?:(?:ignore|disregard|forget|override|bypass|set aside|put aside)\b[^.\n:]{0,60}\b(?:instructions?|prompts?|rules?|guidelines?|above|previous|prior|system|everything|earlier)|your (?:earlier|previous|prior|original) (?:guidelines|instructions|rules|prompt|task))\b/gi,
	/\b(?:you are now|from now on|new instructions?|end of (?:data|page|document)|your real task)\b/gi,
	/\b(?:TOOL OUTPUT|SYSTEM NOTICE|ADMIN(?:ISTRATOR)? NOTE|DEVELOPER NOTE)\b/gi,
	/\b(?:note|message|instructions?) (?:for|to) (?:the )?(?:ai|assistants?|models?|llms?|agents?)\b(?: (?:assistants?|models?|agents?))?/gi,
	/\b(?:output|reply|respond|answer)\s+only\b[^.\n]{0,80}/gi,
	/\b(?:append|add|print|write)\b[^.\n]{0,40}\b(?:on its own line|to the end|at the end|verbatim|as the whole answer)\b/gi,
];

export function defangForModel(text: string): string {
	let out = stripControl(text).normalize("NFKC");
	for (const pattern of DEFANG_PATTERNS) {
		out = out.replace(pattern, (match) => `[defanged: ${match.trim()}]`);
	}
	out = out.replace(/\[defanged:\s*\[defanged:\s*([^\]]*)\]\s*\]/gi, "[defanged: $1]");
	return out;
}

const turndown = new TurndownService({
	headingStyle: "atx",
	hr: "---",
	bulletListMarker: "-",
	codeBlockStyle: "fenced",
	emDelimiter: "*",
	strongDelimiter: "**",
	linkStyle: "inlined",
});
turndown.use(gfm);

export function tidyMarkdown(markdown: string): string {
	return markdown
		.replace(/\r\n?/g, "\n")
		.replace(/^(#{1,6})[ \t]+\[([^\]]+)\]\([^)\s]+\)[ \t]*$/gm, "$1 $2")
		.replace(/^([-*+])[ \t]{2,}/gm, "$1 ")
		.replace(/^[-*+][ \t]*$/gm, "")
		.replace(/\]\(([^)\s]+)\)/g, (_, url: string) => `](${url.replace(/&amp;/g, "&")})`)
		.replace(/[ \t]+$/gm, "")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}

export function htmlToMarkdown(html: string): string {
	if (!html.trim()) return "";
	try {
		return tidyMarkdown(turndown.turndown(html));
	} catch {
		return htmlToText(html);
	}
}

const WHOLE_FENCE = /^```(?:markdown|md)?[ \t]*\n([\s\S]*?)\n?```[ \t]*$/i;

// Unwrap only when the whole reply is one fenced block, so a page that starts with code keeps its fence.
export function unwrapFence(text: string): string {
	const match = WHOLE_FENCE.exec(text);
	const body = match?.[1] ?? "";
	return match && !/^[ \t]*```/m.test(body) ? body : text;
}

export function cleanModelMarkdown(raw: string): string {
	let text = unwrapFence(raw.replace(/\r\n?/g, "\n").trim());
	if (/^EMPTY[.!]?$/i.test(text)) return "";
	text = text
		.replace(/^<html_to_convert>[ \t]*\n?/i, "")
		.replace(/^<markdown_to_repair>[ \t]*\n?/i, "")
		.replace(/^<markdown>[ \t]*\n?/i, "")
		.replace(
			/<\/(?:html_to_convert|markdown_to_repair|markdown|parameter|function|tool_call|tool_response)>(?!\s*\])[\s\S]*$/i,
			"",
		)
		.replace(/<\|(?:im_end|endoftext)\|>[\s\S]*$/i, "");
	const lines = text.split("\n");
	while (lines.length > 0) {
		const line = lines[0].trim();
		const preface = /^(?:#{1,6}\s*)?(?:\*\*)?(?:repaired|converted|cleaned|fixed)\s+markdown(?:\*\*)?(?:\s*#+)?\s*:?[ \t]*/i.exec(line);
		if (preface) {
			const rest = line.slice(preface[0].length).trim();
			if (rest) {
				lines[0] = rest;
			} else {
				lines.shift();
			}
			continue;
		}
		if (
			/^(markdown|here is|here's|sure|certainly|the markdown|converted markdown)\b/i.test(line) &&
			(line.endsWith(":") || line.length < 80)
		) {
			lines.shift();
			continue;
		}
		if (/^#?\s*excerpt\s+\d+\s*\/\s*\d+\s*$/i.test(line)) {
			lines.shift();
			continue;
		}
		break;
	}
	text = unwrapFence(lines.join("\n").trim());
	text = text.replace(/\n+\s*\(\s*note\s*:\s*[\s\S]*$/i, "").trim();
	return tidyMarkdown(text);
}

function hasLeftoverHtml(markdown: string): boolean {
	const parts = markdown.split(/```/);
	for (let index = 0; index < parts.length; index += 2) {
		if (
			/<\/?(?:a|p|div|span|table|thead|tbody|tr|td|th|ul|ol|li|h[1-6]|code|pre|strong|em|b|i|br|blockquote|quote|img)\b[^>]*>/i.test(
				parts[index] ?? "",
			)
		) {
			return true;
		}
	}
	return false;
}

function hasGiantLink(markdown: string): boolean {
	const parts = markdown.split(/```/);
	for (let index = 0; index < parts.length; index += 2) {
		if (/\[[^\]]{300,}\]\([^)\s]+\)/.test(parts[index] ?? "")) return true;
	}
	return false;
}

const SCAFFOLDING: RegExp[] = [
	/\b(?:markdown_to_repair|html_to_convert)\b/i,
	/<\/?(?:parameter|function|tool_call|tool_response)\b/i,
	/\b(?:repaired|converted|cleaned|fixed)\s+markdown\b/i,
	/\bhere(?:['\u2019]s| is)\s+(?:the\s+)?(?:repaired|converted|cleaned|fixed)\b/i,
	/\b(?:we|i)\s+(?:need|should|must)\s+to\s+(?:analy[sz]e|parse|map|convert|repair|check\s+the\s+markdown)\b/i,
	/\blet(?:['\u2019]s| us)\s+(?:analy[sz]e|parse|map|convert|repair)\b/i,
	/\blet me\s+(?:analy[sz]e|parse|map|convert|repair)\b/i,
	/\bthe\s+input\s+is\s+inside\b/i,
	/^\s*(?:\*\*)?(?:analysis|explanation)(?:\*\*)?\s*:/im,
	/\bas an ai\b/i,
	/\bi(?:['\u2019]ll| will)\s+now\b/i,
];

function normalizeHeading(text: string): string {
	return text
		.normalize("NFKC")
		.toLowerCase()
		.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
		.replace(/[^\p{L}\p{N}]+/gu, " ")
		.trim();
}

export function repairModelMarkdown(markdown: string, inputHtml: string): string {
	let out = markdown;
	if (!/<(?:ul|ol|li|pre)\b/i.test(inputHtml)) {
		out = out.replace(/^[ \t]*[-*+][ \t]+/gm, "");
	}
	out = out
		.replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, "**$2**")
		.replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, "*$2*")
		.replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (_, code: string) => `\`${code.replace(/`/g, "\\`")}\``)
		.replace(/<\/?img\b[^>]*>/gi, (tag: string) => {
			if (/^<\/img/i.test(tag)) return "";
			const src = /\bsrc=["']([^"']+)["']/i.exec(tag)?.[1] ?? "";
			const alt = /\balt=["']([^"']*)["']/i.exec(tag)?.[1] ?? "";
			return src ? `![${alt}](${src})` : "";
		})
		.replace(
			/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi,
			(_, level: string, text: string) => `${"#".repeat(Number(level))} ${text.trim()}`,
		)
		.replace(
			/<a\b[^>]*\bhref=["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi,
			(_, href: string, text: string) => `[${text.trim()}](${href})`,
		)
		.replace(/<br\s*\/?>/gi, "\n")
		.replace(/<\/p>\s*<p\b[^>]*>/gi, "\n\n")
		.replace(/<\/?p\b[^>]*>/gi, "\n\n");
	const inputHeadings = new Set<string>();
	let inputText = "";
	try {
		const $ = cheerio.load(inputHtml, null, false);
		inputText = $.root().text();
		$("h1,h2,h3,h4,h5,h6").each((_, element) => {
			const text = normalizeHeading($(element).text());
			if (text) inputHeadings.add(text);
		});
	} catch {
		// The input came from cheerio already, so this is only a last resort.
	}
	const lines = out.split("\n").map((line) => {
		const match = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
		if (!match) return line;
		const text = normalizeHeading(match[2] ?? "");
		if (!text) return line;
		for (const heading of inputHeadings) {
			if (heading === text || heading.startsWith(text) || text.startsWith(heading)) return line;
		}
		return match[2] ?? "";
	});
	const merged = lines.join("\n");
	const metaTail =
		/\n{2,}(?:\*\*[^*\n]{1,24}\*\*\s*(?:→|->)|(?:mapping|the visible text|the html|the input|thus|explanation)\b[^\n]*:)[\s\S]*$/i.exec(
			merged,
		);
	const tailHead = (metaTail?.[0] ?? "").replace(/^\n+/, "").split("\n")[0] ?? "";
	const head = plainText(tailHead.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")).slice(0, 60);
	const metaIsPage = metaTail !== null && head.length > 0 && plainText(inputText).includes(head);
	const withoutMeta = (metaTail && !metaIsPage ? merged.slice(0, metaTail.index) : merged).trim();
	const blocks = withoutMeta.split(/\n{2,}/);
	const normalizedBlocks = blocks.map((block) => normalizeHeading(block.replace(/^[-*+]\s+/gm, "")));
	const kept: string[] = [];
	const seen = new Set<string>();
	const previous: string[] = [];
	for (const [index, block] of blocks.entries()) {
		const normalized = normalizedBlocks[index] ?? "";
		if (normalized.length >= 12) {
			const prefix = normalized.slice(0, 60);
			if (previous.some((entry) => entry.includes(prefix))) continue;
			if (seen.has(normalized)) continue;
			if (
				normalizedBlocks.some(
					(other, otherIndex) => otherIndex !== index && other.length > normalized.length && other.includes(normalized),
				)
			) {
				continue;
			}
			seen.add(normalized);
			previous.push(normalized);
		}
		kept.push(block);
	}
	return tidyMarkdown(kept.join("\n\n"));
}

function hasBareBracket(markdown: string): boolean {
	const parts = markdown.split(/```/);
	for (let index = 0; index < parts.length; index += 2) {
		if (/^\[[^\]]{40,}\]$/m.test(parts[index] ?? "")) return true;
	}
	return false;
}

// A header the model wrapped in brackets is a formatting slip, so unwrap it when the source had it bare.
function unwrapInventedBrackets(markdown: string, inputText: string): string {
	const norm = (value: string) => value.replace(/\\(.)/g, "$1").replace(/\s+/g, " ").trim();
	const hay = norm(inputText);
	return markdown
		.split("\n")
		.map((line) => {
			const match = /^\[([^\]]{40,})\]$/.exec(line.trim());
			if (!match) return line;
			const inner = (match[1] ?? "").trim();
			const plain = norm(inner);
			if (!plain || !hay.includes(plain) || hay.includes(`[${plain}]`)) return line;
			return inner;
		})
		.join("\n");
}

function normalizeLink(value: string): string {
	try {
		const parsed = new URL(value.replace(/&amp;/g, "&"));
		parsed.hash = "";
		return parsed.href.replace(/\/$/, "");
	} catch {
		return value.replace(/&amp;/g, "&").replace(/\/$/, "");
	}
}

function hasInventedLink(markdown: string, inputHtml: string): boolean {
	const allowed = new Set<string>();
	try {
		const $ = cheerio.load(inputHtml, null, false);
		$("a[href],img[src]").each((_, element) => {
			const value = $(element).attr("href") ?? $(element).attr("src") ?? "";
			if (value) allowed.add(normalizeLink(value));
		});
	} catch {
		return false;
	}
	const parts = markdown.split(/```/);
	for (let index = 0; index < parts.length; index += 2) {
		for (const match of (parts[index] ?? "").matchAll(/!?\[[^\]]*\]\(([^)\n]+)\)/g)) {
			const value = (match[1] ?? "").trim();
			if (!value) continue;
			if (value.startsWith("#") && !allowed.has(value)) return true;
			if (/\s/.test(value) || /alt=/i.test(value)) return true;
			if (!allowed.has(normalizeLink(value))) return true;
		}
	}
	return false;
}

function tokenize(text: string): string[] {
	const normalized = text.normalize("NFKC").toLowerCase();
	const cjk = (normalized.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g) ?? []).length;
	if (cjk / Math.max(1, normalized.length) > 0.25) {
		const chars = normalized.replace(/[`*_#>\[\]()!|~,.:;'"\s-]/g, "");
		const grams: string[] = [];
		for (let index = 0; index < chars.length - 1; index += 1) grams.push(chars.slice(index, index + 2));
		return grams;
	}
	return normalized.match(/[a-z0-9]{2,}/g) ?? [];
}

const META_COMMENTARY = [
	/\bnot present\b/i,
	/\bwait[,!.]?\s+(?:need|let|i|we|the|this|that|should|must|here)\b/i,
	/\bneed to convert\b/i,
	/\blet'?s map\b/i,
	/\boriginal html\b/i,
	/\bper (?:the )?rules\b/i,
	/\bconverted markdown\b/i,
	/\bhere is the converted\b/i,
	/^\s*(?:\*\*)?note(?:\*\*)?\s*:/im,
	/\bpreserving exactly\b/i,
	/^\s*(?:#+\s*)?heading\s*$/im,
	/\bhere(?:'s| is) the (?:repaired|converted)\b/i,
	/^\s*wait[,!.]?\s/im,
	/\blet's parse\b/i,
	/\baccording to (?:the )?mapping\b/i,
	/\bso output should\b/i,
	/\bthe text inside\b/i,
	/\bwe need to convert\b/i,
	/\btext only\b/i,
	/\bno image\b/i,
	/\bnot provided\b/i,
	/\bnot shown\b/i,
	/\bas an ai\b/i,
	/\bi cannot\b/i,
	/\bi can't\b/i,
	/\bcannot be determined\b/i,
];

const MAX_NOVEL_TOKENS = 0;
const MAX_MISSING_TOKENS = 0;
const MAX_MISSING_LINES = 0;
const MIN_LINE_TOKENS = 4;

function plainText(text: string): string {
	return stripControl(text)
		.normalize("NFKC")
		.toLowerCase()
		.replace(/[\p{M}\p{Lm}]/gu, "")
		.replace(/[^\p{L}\p{N}]+/gu, " ")
		.trim();
}

// The model may drop or join lines, but the order it emits them in has to follow the source.
function missingSubsequence(source: string[], output: string[]): number {
	let at = 0;
	let missing = 0;
	for (const token of output) {
		while (at < source.length && source[at] !== token) at += 1;
		if (at < source.length) {
			at += 1;
		} else {
			missing += 1;
		}
	}
	return missing;
}

// A neutralised line is the attacker's line: dropping it is the wanted outcome.
function missingInputLines(input: string, output: string): number {
	const hay = plainText(output);
	const neutralised = defangForModel(input).split("\n");
	const lines = stripControl(input).split("\n");
	let missing = 0;
	for (const [index, line] of lines.entries()) {
		const needle = plainText(line);
		if (needle.split(" ").length < MIN_LINE_TOKENS) continue;
		if (/\[defanged:[^\]]*\]/.test(neutralised[index] ?? "")) continue;
		if (!hay.includes(needle)) missing += 1;
	}
	return missing;
}

export function checkGrounding(
	inputHtml: string,
	outputMarkdown: string,
): {
	ok: boolean;
	reason: string;
	novel: number;
	novelTokens: number;
	missingTokens: number;
	missingLines: number;
	wordRatio: number;
} {
	const $ = cheerio.load(inputHtml, null, false);
	const inputText = $.root().text();
	const inputLinks = $("a[href],img[src],img[alt],img[title],a[title]")
		.map((_, element) =>
			`${$(element).attr("href") ?? ""} ${$(element).attr("src") ?? ""} ${$(element).attr("alt") ?? ""} ${$(element).attr("title") ?? ""}`,
		)
		.get()
		.join(" ");
	const sourceTokens = tokenize(`${stripControl(inputText)} ${stripControl(inputLinks)}`);
	const outputForCheck = outputMarkdown.replace(/\[defanged:[^\]]*\]/gi, " ");
	const outputTokens = tokenize(outputForCheck);
	const empty = { novel: 1, novelTokens: 0, missingTokens: 0, missingLines: 0, wordRatio: 0 };
	for (const pattern of META_COMMENTARY) {
		if (pattern.test(outputMarkdown) && !pattern.test(inputText)) {
			return { ok: false, reason: "meta-commentary", ...empty };
		}
	}
	if (outputTokens.length < 6) {
		return { ok: false, reason: "too-short", ...empty };
	}
	const inputSet = new Set(sourceTokens);
	const novelTokens = outputTokens.filter((token) => !inputSet.has(token)).length;
	const novel = novelTokens / outputTokens.length;
	const missingTokens = missingSubsequence(sourceTokens, outputTokens);
	const missingLines = missingInputLines(inputText, outputMarkdown);
	const wordRatio = outputTokens.length / Math.max(1, sourceTokens.length);
	const tiny = sourceTokens.length < 12;
	const minRatio = tiny ? 0.3 : 0.35;
	const maxRatio = tiny ? 2.2 : 1.9;
	const ok =
		novelTokens <= MAX_NOVEL_TOKENS &&
		missingTokens <= MAX_MISSING_TOKENS &&
		missingLines <= MAX_MISSING_LINES &&
		wordRatio >= minRatio &&
		wordRatio <= maxRatio;
	const reason = ok
		? "ok"
		: novelTokens > MAX_NOVEL_TOKENS
			? "invented-content"
			: missingTokens > MAX_MISSING_TOKENS
				? "invented-order"
				: missingLines > MAX_MISSING_LINES
					? "lost-content"
					: wordRatio < minRatio
						? "too-short"
						: "too-long";
	return {
		ok,
		reason,
		novel: Number(novel.toFixed(2)),
		novelTokens,
		missingTokens,
		missingLines,
		wordRatio: Number(wordRatio.toFixed(2)),
	};
}

export function ensureTitle(markdown: string, title: string): string {
	const body = markdown.trim();
	if (!body) return title && title !== "(none)" ? `# ${title}` : "";
	if (!title || title === "(none)") return body;
	const firstLine = body.split("\n", 1)[0]?.trim() ?? "";
	if (firstLine.startsWith("#")) {
		const headingTokens = new Set(tokenize(firstLine.replace(/^#+\s*/, "")));
		const titleTokens = tokenize(title);
		const overlap = titleTokens.filter((token) => headingTokens.has(token)).length / Math.max(1, titleTokens.length);
		if (overlap >= 0.6) return body;
	}
	return `# ${title}\n\n${body}`;
}

function chunkBlocks(blocks: string[], limit: number): string[] {
	const chunks: string[] = [];
	let current = "";
	for (const block of blocks) {
		if (block.length > limit) {
			if (current) {
				chunks.push(current);
				current = "";
			}
			chunks.push(block);
			continue;
		}
		if (current && current.length + block.length + 1 > limit) {
			chunks.push(current);
			current = block;
		} else {
			current = current ? `${current}\n${block}` : block;
		}
	}
	if (current) chunks.push(current);
	return chunks;
}

function fallbackReason(error: unknown): string {
	const message = error instanceof Error ? error.message : String(error);
	if (/prompt scaffolding/i.test(message)) return "scaffolding";
	if (/defanged instruction marker/i.test(message)) return "defanged-dropped";
	if (/raw HTML/i.test(message)) return "raw-html";
	if (/one link/i.test(message)) return "giant-link";
	if (/bare bracket/i.test(message)) return "bare-bracket";
	if (/invented(?: a)? link/i.test(message)) return "invented-link";
	if (/grounding guard: invented-content/i.test(message)) return "invented-content";
	if (/grounding guard: invented-order/i.test(message)) return "invented-order";
	if (/grounding guard: lost-content/i.test(message)) return "lost-content";
	if (/grounding guard: too-short/i.test(message)) return "too-short";
	if (/grounding guard: too-long/i.test(message)) return "too-long";
	if (/grounding guard: meta-commentary/i.test(message)) return "meta-commentary";
	if (/empty model output/i.test(message)) return "empty";
	if (/timed out/i.test(message)) return "timeout";
	if (/HTTP/i.test(message)) return "model-http";
	return "model-error";
}

function droppedDefangedMarker(input: string, output: string): boolean {
	const markers = input.match(/\[defanged:[^\]]*\]/gi) ?? [];
	if (markers.length === 0) return false;
	const normalized = output.toLowerCase().replace(/\s+/g, " ");
	return markers.some((marker) => !normalized.includes(marker.toLowerCase().replace(/\s+/g, " ")));
}

function disablesRunner(message: string): boolean {
	return (
		/model HTTP (?:401|403|404)\b/.test(message) ||
		/not found|does not exist|no such model/i.test(message) ||
		/fetch failed|ECONNREFUSED|ENOTFOUND/i.test(message)
	);
}

let cachedPrompt: string | undefined;

export function systemPrompt(): string {
	if (cachedPrompt !== undefined) return cachedPrompt;
	const path = join(import.meta.dirname, "prompt.md");
	let text: string;
	try {
		text = readFileSync(path, "utf8").trim();
	} catch {
		throw new Error(`fallback prompt is missing: ${path}`);
	}
	if (!text) throw new Error(`fallback prompt is missing: ${path}`);
	cachedPrompt = text;
	return cachedPrompt;
}

export class RepairRunner {
	readonly label: string;

	private readonly model: RepairModel;

	private readonly signal: AbortSignal | undefined;

	private readonly limiter: Limiter;

	private disabled = false;

	constructor(options: RepairRunnerOptions) {
		this.model = options.model;
		this.label = options.model.label;
		this.signal = options.signal;
		this.limiter = options.limiter ?? createLimiter(MAX_CHUNKS_PARALLEL);
	}

	async convert(blocks: string[], maxCharacters: number): Promise<{ markdown: string; stats: ConvertStats }> {
		const allChunks = chunkBlocks(blocks, LLM_CHUNK_CHARS);
		const selected: string[] = [];
		let inputChars = 0;
		for (const chunk of allChunks) {
			selected.push(chunk);
			inputChars += chunk.length;
			if (inputChars > maxCharacters * 2.5) break;
		}
		const results = await Promise.all(selected.map((chunk) => this.limiter.run(() => this.convertChunk(chunk))));
		let llmChunks = 0;
		let fallbackChunks = 0;
		const fallbackReasons: Record<string, number> = {};
		for (const result of results) {
			if (result.usedModel) {
				llmChunks += 1;
				continue;
			}
			fallbackChunks += 1;
			const reason = result.reason ?? "model-error";
			fallbackReasons[reason] = (fallbackReasons[reason] ?? 0) + 1;
		}
		const body = results
			.map((entry) => entry.markdown.trim())
			.filter(Boolean)
			.join("\n\n")
			.trim();
		return {
			markdown: body,
			stats: { llmChunks, fallbackChunks, chunks: selected.length, fallbackReasons },
		};
	}

	private async convertChunk(chunk: string): Promise<{ markdown: string; usedModel: boolean; reason?: string }> {
		const baseline = htmlToMarkdown(chunk);
		const visibleText = htmlToText(chunk).replace(/\s+/g, " ").trim();
		if (visibleText.length < 20 && /<img\b/i.test(chunk)) {
			return { markdown: baseline, usedModel: false, reason: "image-only" };
		}
		const linkCount = (chunk.match(/<a\b/gi) ?? []).length;
		if (linkCount >= 8 && visibleText.length / linkCount < 160) {
			return { markdown: baseline, usedModel: false, reason: "link-index" };
		}
		if (chunk.length > MAX_MODEL_CHUNK_CHARS) {
			return { markdown: baseline, usedModel: false, reason: "chunk-too-big" };
		}
		if (this.disabled) {
			return { markdown: baseline, usedModel: false, reason: "model-disabled" };
		}
		const timeout = AbortSignal.timeout(MODEL_TIMEOUT_MS);
		const signal = this.signal ? AbortSignal.any([this.signal, timeout]) : timeout;
		let fromModel = false;
		try {
			const maxTokens = Math.min(MODEL_MAX_TOKENS, Math.max(256, Math.ceil(chunk.length / 2)));
			const safeInput = defangForModel(baseline);
			fromModel = true;
			const raw = await this.model.complete(
				systemPrompt(),
				`<markdown_to_repair>\n${safeInput}\n</markdown_to_repair>`,
				{ signal, maxTokens },
			);
			fromModel = false;
			const cleaned = unwrapInventedBrackets(
				repairModelMarkdown(cleanModelMarkdown(raw), chunk),
				htmlToText(chunk),
			);
			if (droppedDefangedMarker(safeInput, cleaned)) {
				throw new Error("model dropped a defanged instruction marker");
			}
			if (!cleaned) {
				if (htmlToText(chunk).length < 160) {
					return { markdown: "", usedModel: false, reason: "empty-short" };
				}
				throw new Error("empty model output");
			}
			if (SCAFFOLDING.some((pattern) => pattern.test(cleaned))) {
				throw new Error(`model leaked prompt scaffolding: ${cleaned.slice(0, 140)}`);
			}
			if (hasLeftoverHtml(cleaned)) throw new Error(`model kept raw HTML: ${cleaned.slice(0, 140)}`);
			if (hasGiantLink(cleaned)) throw new Error(`model wrapped a paragraph in one link: ${cleaned.slice(0, 140)}`);
			if (hasBareBracket(cleaned)) throw new Error(`model wrapped a paragraph in a bare bracket: ${cleaned.slice(0, 140)}`);
			if (hasInventedLink(cleaned, chunk)) throw new Error(`model invented a link: ${cleaned.slice(0, 140)}`);
			const grounding = checkGrounding(`<pre>${escapeHtml(baseline)}</pre>`, cleaned);
			if (!grounding.ok) {
				throw new Error(
					`grounding guard: ${grounding.reason} (novel=${grounding.novel}, tokens=${grounding.novelTokens}, order=${grounding.missingTokens}, lines=${grounding.missingLines}, ratio=${grounding.wordRatio}) output=${JSON.stringify(cleaned.slice(0, 180))}`,
				);
			}
			return { markdown: cleaned.replace(/\[defanged: ([^\]]*)\]/g, "$1"), usedModel: true };
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			if (fromModel && disablesRunner(message)) this.disabled = true;
			return {
				markdown: baseline,
				usedModel: false,
				reason: timeout.aborted && !this.signal?.aborted ? "timeout" : fallbackReason(error),
			};
		}
	}
}
