import { Readability } from "@mozilla/readability";
import * as cheerio from "cheerio";
import type { CheerioAPI } from "cheerio";
import { parseHTML } from "linkedom";

import { htmlToMarkdown } from "./repair.ts";
import { escapeHtml, htmlToText, stripControl } from "./text.ts";

const TITLE_CHARS = 200;
const BOT_SHELL =
	/(enable javascript|javascript is required|please enable javascript|interactive scripts did not run|checking your browser|verifying your browser|just a moment|access denied|you have been blocked|blocked by network security)/i;
const MARKDOWN_TYPES: Record<string, true> = {
	"text/markdown": true,
	"text/x-markdown": true,
	"application/markdown": true,
};

export interface ExtractedPage {
	title: string;
	text: string;
	blocks: string[];
	source: "readability" | "fallback" | "metadata" | "reddit";
}

interface PageMeta {
	title: string;
	ogTitle: string;
	description: string;
	canonical: string;
	siteName: string;
	jsonLdBody: string;
}

function firstText(values: unknown[]): string {
	for (const value of values) {
		if (typeof value === "string" && value.trim()) return value.trim();
	}
	return "";
}

function sanitizeOneLine(value: unknown, maxChars: number): string {
	if (typeof value !== "string") return "";
	const collapsed = stripControl(value).replace(/\s+/g, " ").trim();
	if (!collapsed) return "";
	if (collapsed.length <= maxChars) return collapsed;
	return `${collapsed.slice(0, maxChars)} [truncated]`;
}

function metaContent($: CheerioAPI, selectors: string[]): string {
	for (const selector of selectors) {
		const value = $(selector).first().attr("content");
		if (value && value.trim()) return value.trim();
	}
	return "";
}

function findJsonLdBody(value: unknown, depth = 0): string {
	if (depth > 7 || value === null || value === undefined) return "";
	if (Array.isArray(value)) {
		let best = "";
		for (const entry of value) {
			const found = findJsonLdBody(entry, depth + 1);
			if (found.length > best.length) best = found;
		}
		return best;
	}
	if (typeof value !== "object") return "";
	const object = value as Record<string, unknown>;
	const type = object["@type"];
	const types = Array.isArray(type) ? type : [type];
	const isArticle = types.some(
		(entry) => typeof entry === "string" && /(Article|Posting|Report|Blog|WebPage)/i.test(entry),
	);
	let best = "";
	if (isArticle) {
		for (const key of ["articleBody", "text"]) {
			const candidate = object[key];
			if (typeof candidate === "string" && candidate.trim().length > best.length) best = candidate.trim();
		}
	}
	for (const entry of Object.values(object)) {
		const found = findJsonLdBody(entry, depth + 1);
		if (found.length > best.length) best = found;
	}
	return best;
}

function readMeta(html: string): PageMeta {
	let $: CheerioAPI;
	try {
		$ = cheerio.load(html);
	} catch {
		return { title: "", ogTitle: "", description: "", canonical: "", siteName: "", jsonLdBody: "" };
	}
	const title = firstText([$("title").first().text(), metaContent($, ['meta[property="og:title"]'])]);
	const ogTitle = metaContent($, ['meta[property="og:title"]', 'meta[name="twitter:title"]']);
	const description = metaContent($, [
		'meta[property="og:description"]',
		'meta[name="twitter:description"]',
		'meta[name="description"]',
	]);
	const canonical = firstText([$('link[rel="canonical"]').first().attr("href")]);
	const siteName = metaContent($, ['meta[property="og:site_name"]']);
	let jsonLdBody = "";
	$('script[type="application/ld+json"]').each((_, element) => {
		const raw = $(element).text();
		if (!raw || raw.length > 2_000_000) return;
		try {
			const parsed = JSON.parse(raw) as unknown;
			const found = findJsonLdBody(parsed);
			if (found.length > jsonLdBody.length) jsonLdBody = found;
		} catch {
			// Broken JSON-LD is common; ignore it.
		}
	});
	return {
		title: sanitizeOneLine(title, TITLE_CHARS),
		ogTitle: sanitizeOneLine(ogTitle, TITLE_CHARS),
		description: sanitizeOneLine(description, 4_000),
		canonical,
		siteName: sanitizeOneLine(siteName, 120),
		jsonLdBody,
	};
}

export function hostOf(url: string): string {
	try {
		return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
	} catch {
		return "";
	}
}

function isXHost(host: string): boolean {
	return host === "x.com" || host === "twitter.com" || host.endsWith(".x.com") || host.endsWith(".twitter.com");
}

export function isRedditHost(host: string): boolean {
	return host === "reddit.com" || host.endsWith(".reddit.com");
}

function readWithReadability(
	html: string,
	url: string,
): {
	title: string;
	content: string;
	textContent: string;
} | null {
	try {
		const { document } = parseHTML(html);
		const reader = new Readability(document as unknown as Document, {
			charThreshold: 80,
			keepClasses: false,
		});
		const parsed = reader.parse();
		if (!parsed) return null;
		return {
			title: parsed.title ?? "",
			content: parsed.content ?? "",
			textContent: parsed.textContent ?? "",
		};
	} catch {
		return null;
	}
}

function fallbackMainHtml(html: string): string {
	try {
		const $ = cheerio.load(html);
		$("script,style,noscript,svg,iframe,form,nav,header,footer,aside,button,select,template").remove();
		const main = $("main").first();
		const article = $("article").first();
		const body = $("body").first();
		const picked = main.length > 0 && main.text().trim().length > 80 ? main : article.length > 0 ? article : body;
		return picked.html() ?? "";
	} catch {
		return "";
	}
}

function absoluteUrl(value: string | undefined, baseUrl: string): string | null {
	if (!value) return null;
	const raw = value.trim();
	if (!raw || raw.startsWith("data:") || raw.startsWith("blob:")) return null;
	try {
		const url = new URL(raw, baseUrl);
		if (url.protocol === "http:" || url.protocol === "https:") return url.href;
		if (url.protocol === "mailto:") return url.href;
	} catch {
		return null;
	}
	return null;
}

function compactHtml(html: string, baseUrl: string): string {
	const $ = cheerio.load(html, null, false);
	$("script,style,noscript,svg,iframe,form,nav,header,footer,aside,button,select,template").remove();
	$("*")
		.contents()
		.filter((_, node) => node.type === "comment")
		.remove();
	$("*").each((_, element) => {
		if (!("attribs" in element) || !element.attribs) return;
		const tag = element.tagName?.toLowerCase() ?? "";
		const attributes: Record<string, string> = {};
		if (tag === "a") {
			const href = absoluteUrl(element.attribs.href, baseUrl);
			if (href) attributes.href = href;
		} else if (tag === "img") {
			const src = absoluteUrl(element.attribs.src, baseUrl);
			if (src) attributes.src = src;
			if (element.attribs.alt) attributes.alt = element.attribs.alt;
		} else if (tag === "td" || tag === "th") {
			for (const name of ["colspan", "rowspan"]) {
				const value = element.attribs[name];
				if (value) attributes[name] = value;
			}
		} else if (tag === "ol") {
			const start = element.attribs.start;
			if (start && /^\d+$/.test(start)) attributes.start = start;
		} else if (tag === "pre" || tag === "code") {
			const className = element.attribs.class;
			const language = className?.split(/\s+/).find((entry) => /^language-[\w+-]+$/.test(entry));
			if (language) attributes.class = language;
		}
		for (const name of Object.keys(element.attribs)) $(element).removeAttr(name);
		for (const [name, value] of Object.entries(attributes)) $(element).attr(name, value);
	});
	return $.html().trim();
}

const BLOCK_SELECTOR = "h1,h2,h3,h4,h5,h6,p,ul,ol,blockquote,pre,table,figure,dl,hr";

function extractBlocks(contentHtml: string, baseUrl: string): string[] {
	if (!contentHtml.trim()) return [];
	const $ = cheerio.load(`<div id="local-fetch-root">${contentHtml}</div>`, null, false);
	const root = $("#local-fetch-root");
	root.find("script,style,noscript,svg,iframe,form,nav,header,footer,aside,button,select,template").remove();
	const blocks: string[] = [];
	root.find(BLOCK_SELECTOR).each((_, element) => {
		const node = $(element);
		if (node.find(BLOCK_SELECTOR).length > 0) return;
		const tag = element.tagName?.toLowerCase() ?? "";
		const text = node.text().trim();
		const hasImage = node.find("img").length > 0;
		if (!text && tag !== "hr" && !hasImage) return;
		if (text.length < 2 && tag !== "hr" && !hasImage) return;
		const compact = compactHtml($.html(element), baseUrl);
		if (compact) blocks.push(compact);
	});
	if (blocks.length === 0) {
		const compact = compactHtml(root.html() ?? "", baseUrl);
		if (compact) blocks.push(compact);
	}
	return blocks;
}

export function extractArticle(html: string, url: string): ExtractedPage {
	const meta = readMeta(html);
	const host = hostOf(url);
	const parsed = readWithReadability(html, url);
	let h1 = "";
	let h2 = "";
	try {
		const $ = cheerio.load(html);
		h1 = $("h1").first().text().replace(/\s+/g, " ").trim();
		h2 = $("h2")
			.first()
			.text()
			.replace(/\s+/g, " ")
			.trim()
			.replace(/\s+by\s+.+$/i, "")
			.trim();
	} catch {
		// A broken heading is not fatal.
	}
	const brandHeading = !h1 || h1.toLowerCase() === host || h1.toLowerCase().includes(host.replace(/^www\./, ""));
	const genericH2 =
		/^(?:post|posts|comments?|menu|share|related|more|home|search|profile|login|sign up|article|story|useful links|quick links|links|navigation|recent|popular|latest|featured|about|contact)$/i.test(
			h2,
		);
	let title =
		firstText([brandHeading ? "" : h1, genericH2 ? "" : h2, parsed?.title, meta.ogTitle, meta.title, host]) ||
		"(none)";
	let contentHtml = parsed?.content ?? "";
	let contentText = (parsed?.textContent ?? "").trim();
	let source: ExtractedPage["source"] = "readability";

	if (isXHost(host) && meta.description) {
		contentHtml = `<p>${escapeHtml(meta.description)}</p>`;
		contentText = meta.description;
		source = "metadata";
	}

	if (source !== "metadata" && (!contentHtml || contentText.length < 40)) {
		const fallback = fallbackMainHtml(html);
		if (fallback) {
			contentHtml = fallback;
			contentText = htmlToText(fallback);
			source = "fallback";
		}
	}

	if (contentText.length < 40 && meta.jsonLdBody.length > 40) {
		contentHtml = `<p>${escapeHtml(meta.jsonLdBody)}</p>`;
		contentText = meta.jsonLdBody;
		source = "metadata";
	}

	if (contentText.length < 40 && meta.description.length > 40) {
		contentHtml = `<p>${escapeHtml(meta.description)}</p>`;
		contentText = meta.description;
		source = "metadata";
	}

	if (contentText.length < 3_000 && BOT_SHELL.test(contentText)) {
		throw new Error("Blocked or JavaScript-only page: local fetch got a challenge or fallback shell.");
	}
	if (isRedditHost(host) && (/^welcome to reddit$/i.test(contentText) || contentText.length < 40)) {
		throw new Error("Reddit returned a login or challenge wall.");
	}
	if (!contentHtml || contentText.length < 20) {
		throw new Error("No readable article content: the page may need JavaScript, a login or a different IP.");
	}

	if (
		meta.description.length > 40 &&
		!contentText.toLowerCase().includes(meta.description.toLowerCase().slice(0, 80)) &&
		(contentText.length < 600 || isXHost(host))
	) {
		contentHtml = `<p>${escapeHtml(meta.description)}</p>\n${contentHtml}`;
		contentText = `${meta.description} ${contentText}`;
	}

	if (meta.jsonLdBody.length > 500 && meta.jsonLdBody.length > contentText.length * 1.5) {
		contentHtml = `<p>${escapeHtml(meta.jsonLdBody)}</p>`;
		contentText = meta.jsonLdBody;
		source = "metadata";
	}

	if (!title || title === host) {
		title = meta.ogTitle || meta.title || host || "(none)";
	}

	const blocks = extractBlocks(contentHtml, url);
	if (blocks.length === 0) {
		const text = htmlToText(contentHtml);
		if (text) blocks.push(`<p>${escapeHtml(text)}</p>`);
	}
	return {
		title: sanitizeOneLine(title, TITLE_CHARS) || "(none)",
		text: contentText.replace(/\s+/g, " ").trim(),
		blocks,
		source,
	};
}

export function redditEmbedUrl(url: string): string | null {
	try {
		const parsed = new URL(url);
		if (!isRedditHost(hostOf(url)) || !/\/comments\/[a-z0-9]+/i.test(parsed.pathname)) return null;
		parsed.hostname = "embed.reddit.com";
		parsed.search = "";
		parsed.hash = "";
		return parsed.href;
	} catch {
		return null;
	}
}

export function redditCommentsUrl(url: string): string | null {
	try {
		const parsed = new URL(url);
		if (!isRedditHost(hostOf(url)) || !/\/comments\/[a-z0-9]+/i.test(parsed.pathname)) return null;
		const path = parsed.pathname.replace(/\/+$/, "");
		return `https://www.reddit.com${path}.embed?limit=500`;
	} catch {
		return null;
	}
}

export function decodeRedditEmbed(body: string): string {
	const match = /document\.write\("([\s\S]*)"\);?\s*$/.exec(body);
	if (!match) return body;
	const raw = match[1] ?? "";
	try {
		return JSON.parse(`"${raw.replace(/\\'/g, "'")}"`) as string;
	} catch {
		return raw
			.replace(/\\"/g, '"')
			.replace(/\\n/g, "\n")
			.replace(/\\\//g, "/")
			.replace(/\\\\/g, "\\");
	}
}

export function extractRedditPost(html: string, url: string): ExtractedPage {
	const meta = readMeta(html);
	const $ = cheerio.load(html);
	const title =
		firstText([
			$("shreddit-embed-title").first().text(),
			$("h1").first().text(),
			$("title").first().text(),
			meta.ogTitle,
		]) || "(none)";
	let article: ExtractedPage | null = null;
	try {
		article = extractArticle(html, url);
	} catch {
		article = null;
	}
	const blocks = (article?.blocks ?? []).filter((block) => {
		const text = htmlToText(block);
		const hasImage = /<img\b/i.test(block);
		return (text.length > 0 || hasImage) && !/^(posted by|join|view on reddit|read more)\b/i.test(text);
	});
	const image = $("img")
		.toArray()
		.map((element) => $(element))
		.find((element) => /(?:preview|external-preview|i)\.redd\.it/.test(element.attr("src") ?? ""));
	if (image) {
		const src = absoluteUrl(image.attr("src"), url);
		if (src) {
			const alt = image.attr("alt") || title;
			blocks.unshift(`<p><img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}"></p>`);
		}
	}
	let postUrl = "";
	try {
		const raw = $("shreddit-screenview-data").first().attr("data") ?? "";
		const data = JSON.parse(raw) as { post?: { url?: unknown } };
		if (typeof data.post?.url === "string") postUrl = data.post.url;
	} catch {
		// The screenview blob is optional.
	}
	if (postUrl && !/[.]redd[.]it\//i.test(postUrl) && !postUrl.includes("/comments/")) {
		blocks.unshift(`<p><a href="${escapeHtml(postUrl)}">${escapeHtml(title)}</a></p>`);
	}
	return {
		title: sanitizeOneLine(title, TITLE_CHARS) || "(none)",
		text: article?.text && article.text.length > 20 ? article.text : title,
		blocks,
		source: "reddit",
	};
}

export function extractRedditComments(html: string, baseUrl: string): string {
	const $ = cheerio.load(html);
	const comments: string[] = [];
	const seen = new Set<string>();
	$(".reddit-link").each((_, element) => {
		const node = $(element);
		const author = node.find("small a b").first().text().trim();
		const body = node.find(".md").first();
		if (!author || !body.length) return;
		if (/^(?:automoderator|\[deleted\])$/i.test(author)) return;
		const markdown = htmlToMarkdown($.html(body));
		if (!markdown || seen.has(markdown)) return;
		seen.add(markdown);
		const score = node.find("small span").first().text().trim();
		comments.push(`**${author}**${score ? ` (${score})` : ""}\n\n${markdown}`);
	});
	return comments.slice(0, 80).join("\n\n");
}

export function markdownFrontmatter(text: string): { title: string; body: string } {
	if (!/^---\r?\n/.test(text)) return { title: "", body: text };
	const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
	if (!match || !/^[\w-]+\s*:/m.test(match[1] ?? "")) return { title: "", body: text };
	let title = "";
	for (const line of (match[1] ?? "").split(/\r?\n/)) {
		const found = /^title\s*:\s*(.+)$/i.exec(line);
		if (found) {
			title = (found[1] ?? "").trim().replace(/^['"]|['"]$/g, "");
			break;
		}
	}
	return { title, body: text.slice(match[0].length).trim() };
}

export function titleFromMarkdown(text: string, fallback: string): string {
	const frontmatter = markdownFrontmatter(text).title;
	const heading = /^#\s+(.+)$/m.exec(text)?.[1] ?? "";
	return sanitizeOneLine(frontmatter || heading || fallback, TITLE_CHARS) || "(none)";
}

export function titleFromText(text: string, url: string): string {
	const line = text
		.split(/\r?\n/)
		.map((entry) => entry.trim())
		.find(Boolean);
	return sanitizeOneLine(line ?? hostOf(url), TITLE_CHARS) || "(none)";
}

export function findMarkdownAlternates(html: string, baseUrl: string, linkHeader: string): string[] {
	const found: string[] = [];
	try {
		const $ = cheerio.load(html);
		$("link[rel]").each((_, element) => {
			const node = $(element);
			const rel = (node.attr("rel") ?? "").toLowerCase().split(/\s+/);
			if (!rel.includes("alternate")) return;
			const type = (node.attr("type") ?? "").toLowerCase().split(";")[0]?.trim() ?? "";
			const href = node.attr("href");
			if (!href) return;
			const looksMarkdown = MARKDOWN_TYPES[type] === true || (!type && /\.(?:md|markdown)(?:[?#]|$)/i.test(href));
			if (!looksMarkdown) return;
			const absolute = absoluteUrl(href, baseUrl);
			if (absolute && /^https?:/i.test(absolute)) found.push(absolute);
		});
	} catch {
		// A broken head is common; the header may still name an alternate.
	}
	for (const match of linkHeader.matchAll(/<([^>]+)>([^,]*)/g)) {
		const params = match[2] ?? "";
		if (!/rel\s*=\s*"?alternate"?/i.test(params)) continue;
		const type = /type\s*=\s*"?([^;",]+)/i.exec(params)?.[1]?.toLowerCase().trim() ?? "";
		if (MARKDOWN_TYPES[type] !== true) continue;
		const absolute = absoluteUrl(match[1] ?? "", baseUrl);
		if (absolute && /^https?:/i.test(absolute)) found.push(absolute);
	}
	return [...new Set(found)];
}
