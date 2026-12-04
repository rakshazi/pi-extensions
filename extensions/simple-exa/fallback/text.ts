import * as cheerio from "cheerio";

export function stripControl(text: string): string {
	return text
		.replace(/\r\n?/g, "\n")
		.replace(/[\u0085\u2028\u2029]/g, "\n")
		.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, "")
		.replace(/[\u00AD\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g, "");
}

export function htmlToText(html: string): string {
	try {
		const $ = cheerio.load(html, null, false);
		$("script,style,noscript,svg,iframe").remove();
		return $.root().text().replace(/\s+/g, " ").trim();
	} catch {
		return "";
	}
}

export function escapeHtml(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}
