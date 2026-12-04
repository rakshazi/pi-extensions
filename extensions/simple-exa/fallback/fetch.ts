import { assertPublicUrl, type HostLookup } from "./guard.ts";
import { ensureTitle, type RepairRunner, tidyMarkdown } from "./repair.ts";
import {
	decodeRedditEmbed,
	extractArticle,
	extractRedditComments,
	extractRedditPost,
	type ExtractedPage,
	findMarkdownAlternates,
	hostOf,
	isRedditHost,
	markdownFrontmatter,
	redditCommentsUrl,
	redditEmbedUrl,
	titleFromMarkdown,
	titleFromText,
} from "./site.ts";

export const REQUEST_TIMEOUT_MS = 30_000;
export const MAX_REDIRECTS = 5;
export const MAX_BODY_BYTES = 8_000_000;

const USER_AGENT =
	"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const MARKDOWN_ACCEPT =
	"text/markdown, text/x-markdown;q=0.9, text/html;q=0.8, application/xhtml+xml;q=0.8, */*;q=0.5";
const HTML_ACCEPT = "text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.5";
const MARKDOWN_TYPES: Record<string, true> = {
	"text/markdown": true,
	"text/x-markdown": true,
	"application/markdown": true,
};
const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);

export interface FallbackPage {
	ok: boolean;
	title: string;
	markdown: string;
	model: string;
	error: string;
}

export type FallbackFetcher = (
	url: string,
	options: { maxCharacters: number; signal?: AbortSignal },
) => Promise<FallbackPage>;

export interface FallbackFetchOptions {
	runner: RepairRunner;
	maxCharacters: number;
	signal?: AbortSignal;
	fetchImpl?: typeof fetch;
	lookup?: HostLookup;
}

interface FetchedPage {
	response: Response;
	finalUrl: string;
}

interface RequestOptions {
	runner: RepairRunner;
	maxCharacters: number;
	signal?: AbortSignal;
	fetchImpl: typeof fetch;
	lookup?: HostLookup;
}

const COOKIE_TTL_MS = 30 * 60 * 1_000;

interface CookieEntry {
	value: string;
	expires: number;
}

const cookieStore = new Map<string, Map<string, CookieEntry>>();

function cookieHeaderFor(host: string): string {
	const jar = cookieStore.get(host);
	if (!jar) return "";
	const now = Date.now();
	const parts: string[] = [];
	for (const [name, entry] of jar) {
		if (entry.expires <= now) {
			jar.delete(name);
			continue;
		}
		parts.push(`${name}=${entry.value}`);
	}
	return parts.join("; ");
}

function rememberCookies(host: string, response: Response): void {
	const headers = response.headers as Headers & { getSetCookie?: () => string[] };
	const combined = response.headers.get("set-cookie");
	const values = headers.getSetCookie?.() ?? (combined ? combined.split(/,(?=[^;]+=)/) : []);
	if (values.length === 0) return;
	const jar = cookieStore.get(host) ?? new Map<string, CookieEntry>();
	for (const raw of values) {
		const pair = raw.split(";", 1)[0] ?? "";
		const equals = pair.indexOf("=");
		if (equals <= 0) continue;
		const name = pair.slice(0, equals).trim();
		const value = pair.slice(equals + 1).trim();
		if (!name) continue;
		let expires = Date.now() + COOKIE_TTL_MS;
		const maxAge = /;\s*max-age=(\d+)/i.exec(raw);
		if (maxAge) expires = Date.now() + Number(maxAge[1]) * 1_000;
		const expiresAt = /;\s*expires=([^;]+)/i.exec(raw);
		if (expiresAt) {
			const parsed = Date.parse(expiresAt[1] ?? "");
			if (Number.isFinite(parsed)) expires = parsed;
		}
		if (!value || expires <= Date.now()) {
			jar.delete(name);
		} else {
			jar.set(name, { value, expires });
		}
	}
	cookieStore.set(host, jar);
}

async function requestPage(
	url: URL,
	options: RequestOptions,
	accept: string,
	timeoutMs: number,
	sendCookies = true,
): Promise<Response> {
	const headers: Record<string, string> = {
		"user-agent": USER_AGENT,
		accept,
		"accept-language": "en-US,en;q=0.9",
		"cache-control": "no-cache",
		"sec-ch-ua": '"Chromium";v="131", "Not_A Brand";v="24"',
		"sec-ch-ua-mobile": "?0",
		"sec-ch-ua-platform": '"Linux"',
		"sec-fetch-dest": "document",
		"sec-fetch-mode": "navigate",
		"sec-fetch-site": "none",
		"sec-fetch-user": "?1",
		"upgrade-insecure-requests": "1",
	};
	const cookie = sendCookies ? cookieHeaderFor(url.hostname) : "";
	if (cookie) headers.cookie = cookie;
	const timeout = AbortSignal.timeout(timeoutMs);
	const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
	return options.fetchImpl(url, {
		method: "GET",
		redirect: "manual",
		headers,
		credentials: "omit",
		signal,
	});
}

async function bootstrapHostCookies(url: URL, options: RequestOptions, timeoutMs: number): Promise<void> {
	const root = new URL("/", url);
	cookieStore.delete(root.hostname);
	const response = await requestPage(root, options, HTML_ACCEPT, timeoutMs, false);
	rememberCookies(root.hostname, response);
	await response.body?.cancel().catch(() => undefined);
}

async function fetchWithRedirects(
	rawUrl: string,
	options: RequestOptions,
	accept = MARKDOWN_ACCEPT,
): Promise<FetchedPage> {
	let current = await assertPublicUrl(rawUrl, options.lookup);
	const timeoutMs = REQUEST_TIMEOUT_MS;
	let authRetried = false;
	for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
		let response: Response;
		try {
			response = await requestPage(current, options, accept, timeoutMs);
		} catch (error) {
			if (options.signal?.aborted) throw new Error("Request cancelled.");
			if (error instanceof Error && error.name === "TimeoutError") {
				throw new Error(`Request timed out after ${timeoutMs / 1000}s.`);
			}
			throw new Error(`Network error: ${error instanceof Error ? error.message : String(error)}`);
		}
		rememberCookies(current.hostname, response);
		if ((response.status === 429 || response.status === 403) && !authRetried) {
			authRetried = true;
			await response.body?.cancel().catch(() => undefined);
			try {
				await bootstrapHostCookies(current, options, timeoutMs);
			} catch {
				return { response: await requestPage(current, options, accept, timeoutMs), finalUrl: current.href };
			}
			if (options.signal?.aborted) throw new Error("Request cancelled.");
			redirects -= 1;
			continue;
		}
		if (REDIRECT_STATUS.has(response.status)) {
			const location = response.headers.get("location");
			await response.body?.cancel().catch(() => undefined);
			if (!location) throw new Error(`HTTP ${response.status} redirect without a Location header.`);
			if (redirects === MAX_REDIRECTS) throw new Error(`Too many redirects (limit ${MAX_REDIRECTS}).`);
			const next = new URL(location, current);
			current = await assertPublicUrl(next.href, options.lookup);
			continue;
		}
		return { response, finalUrl: current.href };
	}
	throw new Error(`Too many redirects (limit ${MAX_REDIRECTS}).`);
}

async function readLimited(response: Response, maxBytes: number): Promise<Uint8Array> {
	const declared = Number(response.headers.get("content-length") ?? "0");
	if (Number.isFinite(declared) && declared > maxBytes) {
		throw new Error(`Page too large: ${declared} bytes (limit ${maxBytes}).`);
	}
	if (!response.body) return new Uint8Array();
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			if (!value) continue;
			total += value.byteLength;
			if (total > maxBytes) {
				await reader.cancel().catch(() => undefined);
				throw new Error(`Page too large: over ${maxBytes} bytes.`);
			}
			chunks.push(value);
		}
	} finally {
		try {
			reader.releaseLock();
		} catch {
			// The reader may already be closed after cancel.
		}
	}
	const output = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		output.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return output;
}

function decodeBody(bytes: Uint8Array, contentType: string): string {
	let charset = /charset\s*=\s*["']?([^;"'\s]+)/i.exec(contentType)?.[1]?.toLowerCase();
	if (!charset) {
		const head = new TextDecoder("latin1").decode(bytes.subarray(0, 4_096));
		charset = /<meta[^>]+charset\s*=\s*["']?([^"'\s/>]+)/i.exec(head)?.[1]?.toLowerCase();
	}
	let decoder: TextDecoder;
	try {
		decoder = new TextDecoder(charset || "utf-8");
	} catch {
		decoder = new TextDecoder("utf-8");
	}
	const text = decoder.decode(bytes);
	return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function jsonMarkdown(value: unknown): string {
	try {
		const text = JSON.stringify(value, null, 2);
		const body = text.length > 200_000 ? `${text.slice(0, 200_000)}\n... [truncated]` : text;
		return `\`\`\`json\n${body}\n\`\`\``;
	} catch {
		return "";
	}
}

function serverMarkdownPage(text: string, fallbackTitle: string, model: string): FallbackPage {
	const frontmatter = markdownFrontmatter(text);
	const title = titleFromMarkdown(text, fallbackTitle);
	return {
		ok: true,
		title,
		markdown: ensureTitle(tidyMarkdown(frontmatter.body), title),
		model,
		error: "",
	};
}

async function fetchMarkdownAlternate(
	url: string,
	options: RequestOptions,
): Promise<{ text: string; finalUrl: string; httpStatus: number } | null> {
	try {
		const fetched = await fetchWithRedirects(url, options, "text/markdown, text/plain;q=0.9, */*;q=0.1");
		if (!fetched.response.ok) {
			await fetched.response.body?.cancel().catch(() => undefined);
			return null;
		}
		const contentType = (fetched.response.headers.get("content-type") ?? "").toLowerCase();
		const mime = contentType.split(";")[0]?.trim() ?? "";
		if (mime === "text/html" || mime === "application/xhtml+xml") {
			await fetched.response.body?.cancel().catch(() => undefined);
			return null;
		}
		if (!MARKDOWN_TYPES[mime] && mime !== "text/plain" && mime !== "") {
			await fetched.response.body?.cancel().catch(() => undefined);
			return null;
		}
		const bytes = await readLimited(fetched.response, MAX_BODY_BYTES);
		const text = decodeBody(bytes, contentType).trim();
		if (!text) return null;
		return { text, finalUrl: fetched.finalUrl, httpStatus: fetched.response.status };
	} catch {
		return null;
	}
}

async function convertRedditPage(url: string, options: RequestOptions): Promise<FallbackPage | null> {
	const embedUrl = redditEmbedUrl(url);
	if (!embedUrl) return null;
	let article: ExtractedPage;
	try {
		const fetched = await fetchWithRedirects(embedUrl, options, HTML_ACCEPT);
		if (!fetched.response.ok) {
			await fetched.response.body?.cancel().catch(() => undefined);
			return null;
		}
		const contentType = (fetched.response.headers.get("content-type") ?? "").toLowerCase();
		const mime = contentType.split(";")[0]?.trim() ?? "";
		if (mime !== "text/html" && mime !== "application/xhtml+xml") {
			await fetched.response.body?.cancel().catch(() => undefined);
			return null;
		}
		const bytes = await readLimited(fetched.response, MAX_BODY_BYTES);
		const html = decodeBody(bytes, contentType);
		article = extractRedditPost(html, embedUrl);
	} catch {
		return null;
	}

	let comments = "";
	const commentsUrl = redditCommentsUrl(url);
	if (commentsUrl) {
		try {
			const fetched = await fetchWithRedirects(commentsUrl, options, HTML_ACCEPT);
			if (fetched.response.ok) {
				const bytes = await readLimited(fetched.response, MAX_BODY_BYTES);
				const raw = decodeBody(bytes, (fetched.response.headers.get("content-type") ?? "").toLowerCase());
				comments = extractRedditComments(decodeRedditEmbed(raw), commentsUrl);
			} else {
				await fetched.response.body?.cancel().catch(() => undefined);
			}
		} catch {
			// The comments are an extra; the post still stands without them.
		}
	}

	const converted = await options.runner.convert(article.blocks, options.maxCharacters);
	const combined = [converted.markdown, comments ? `## Comments\n\n${comments}` : ""].filter(Boolean).join("\n\n");
	return {
		ok: true,
		title: article.title,
		markdown: ensureTitle(combined, article.title),
		model: options.runner.label,
		error: "",
	};
}

async function convertPage(url: string, options: RequestOptions): Promise<FallbackPage> {
	const fetched = await fetchWithRedirects(url, options);
	const { response, finalUrl } = fetched;
	if (!response.ok) {
		return {
			ok: false,
			title: "",
			markdown: "",
			model: options.runner.label,
			error: `HTTP ${response.status} ${response.statusText || ""}`.trim(),
		};
	}
	const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
	const mime = contentType.split(";")[0]?.trim() ?? "";
	const bytes = await readLimited(response, MAX_BODY_BYTES);
	if (bytes.byteLength === 0) {
		return { ok: false, title: "", markdown: "", model: options.runner.label, error: "Empty response body." };
	}

	if (MARKDOWN_TYPES[mime] === true) {
		const text = decodeBody(bytes, contentType).trim();
		if (!text) {
			return {
				ok: false,
				title: "",
				markdown: "",
				model: options.runner.label,
				error: "Empty Markdown response.",
			};
		}
		return serverMarkdownPage(text, hostOf(finalUrl), options.runner.label);
	}
	if (mime === "text/plain") {
		const text = decodeBody(bytes, contentType).trim();
		return {
			ok: true,
			title: titleFromText(text, finalUrl),
			markdown: text,
			model: options.runner.label,
			error: "",
		};
	}
	if (mime === "application/json" || mime === "application/ld+json") {
		const text = decodeBody(bytes, contentType);
		let parsed: unknown;
		try {
			parsed = JSON.parse(text);
		} catch {
			return {
				ok: false,
				title: "",
				markdown: "",
				model: options.runner.label,
				error: "Invalid JSON response.",
			};
		}
		return {
			ok: true,
			title: `JSON ${new URL(finalUrl).pathname}`,
			markdown: jsonMarkdown(parsed),
			model: options.runner.label,
			error: "",
		};
	}
	if (
		mime === "application/xml" ||
		mime === "text/xml" ||
		mime === "application/rss+xml" ||
		mime === "application/atom+xml"
	) {
		const text = decodeBody(bytes, contentType).trim();
		return {
			ok: true,
			title: titleFromText(text, finalUrl),
			markdown: `\`\`\`xml\n${text.slice(0, 200_000)}\n\`\`\``,
			model: options.runner.label,
			error: "",
		};
	}
	const looksHtml =
		mime === "text/html" ||
		mime === "application/xhtml+xml" ||
		(!mime && /^\s*<(!doctype|html)/i.test(decodeBody(bytes.subarray(0, 512), "utf-8")));
	if (!looksHtml) {
		return {
			ok: false,
			title: "",
			markdown: "",
			model: options.runner.label,
			error: `Unsupported content type: ${mime || "unknown"}.`,
		};
	}
	const html = decodeBody(bytes, contentType);
	const alternates = findMarkdownAlternates(html, finalUrl, response.headers.get("link") ?? "");
	for (const alternate of alternates.slice(0, 2)) {
		if (alternate === finalUrl) continue;
		const markdown = await fetchMarkdownAlternate(alternate, options);
		if (markdown) {
			return serverMarkdownPage(markdown.text, hostOf(finalUrl), options.runner.label);
		}
	}
	if (isRedditHost(hostOf(finalUrl))) {
		const reddit = await convertRedditPage(finalUrl, options);
		if (reddit) return reddit;
	}
	const article = extractArticle(html, finalUrl);
	const converted = await options.runner.convert(article.blocks, options.maxCharacters);
	return {
		ok: true,
		title: article.title,
		markdown: ensureTitle(converted.markdown, article.title),
		model: options.runner.label,
		error: "",
	};
}

export async function fetchFallbackPage(url: string, options: FallbackFetchOptions): Promise<FallbackPage> {
	const requestOptions: RequestOptions = {
		runner: options.runner,
		maxCharacters: options.maxCharacters,
		signal: options.signal,
		fetchImpl: options.fetchImpl ?? globalThis.fetch,
		lookup: options.lookup,
	};
	try {
		await assertPublicUrl(url, options.lookup);
	} catch (error) {
		return {
			ok: false,
			title: "",
			markdown: "",
			model: options.runner.label,
			error: error instanceof Error ? error.message : String(error),
		};
	}
	if (redditEmbedUrl(url) !== null) {
		try {
			const reddit = await convertRedditPage(url, requestOptions);
			if (reddit) return reddit;
		} catch {
			// Fall through to the generic page path.
		}
	}
	try {
		return await convertPage(url, requestOptions);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		const host = hostOf(url);
		const xHost =
			host === "x.com" || host === "twitter.com" || host.endsWith(".x.com") || host.endsWith(".twitter.com");
		const hint = isRedditHost(host)
			? " Reddit blocks datacenter IPs and its JSON and RSS endpoints in 2026."
			: xHost
				? " X serves a JavaScript shell to logged-out clients."
				: "";
		return {
			ok: false,
			title: "",
			markdown: "",
			model: options.runner.label,
			error: `${message}${hint}`,
		};
	}
}
