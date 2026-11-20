export const SETTINGS_KEY = "sessionTitle";
export const MAX_PROMPT_CHARS = 4000;
export const MAX_DESCRIPTION_CHARS = 300;
export const MAX_TITLE_CHARS = 60;

// llama.cpp GBNF: the reply can only be <title>none</title> or <title>2 to 12 words</title>.
export const TITLE_GRAMMAR = [
	String.raw`root ::= "<title>" ("none" | word (" " word){1,11}) "</title>"`,
	String.raw`word ::= [^ \t\n<>]{1,24}`,
	"",
].join("\n");

export interface TitleConfig {
	provider: string;
	modelId: string;
	grammar: boolean;
}

export interface TitleSource {
	text?: string;
	skill?: string;
	description?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The sessionTitle section of settings.json: a config, undefined when absent, or a string naming what is wrong. */
export function resolveConfig(settings: unknown): TitleConfig | string | undefined {
	const section = isRecord(settings) ? settings[SETTINGS_KEY] : undefined;
	if (section === undefined || section === false) return undefined;
	if (!isRecord(section)) return `${SETTINGS_KEY} must be an object`;
	const model = typeof section.model === "string" ? section.model.trim() : "";
	const slash = model.indexOf("/");
	if (slash <= 0 || slash === model.length - 1) return `${SETTINGS_KEY}.model must be a provider/model string`;
	return { provider: model.slice(0, slash), modelId: model.slice(slash + 1), grammar: section.grammar === true };
}

// A typed "</user>" or "<title>" would close our own tags, so a space breaks them.
function guard(text: string): string {
	return text.replace(/<(\/?(?:user|skill|title)\b)/gi, "< $1");
}

// Trigger lists after the opening sentence carry example requests, and the model titles those.
function firstSentence(description: string): string {
	const flat = description.replace(/\s+/g, " ").trim();
	return flat.split(/(?<=[.!?])\s+(?=[A-Z`"(])/, 1)[0].slice(0, MAX_DESCRIPTION_CHARS);
}

/** The user message for the title model: an optional <skill> block, then an optional <user> block. */
export function titleInput(source: TitleSource): string {
	const parts: string[] = [];
	if (source.skill) {
		parts.push(`<skill name="${guard(source.skill)}">${guard(firstSentence(source.description ?? ""))}</skill>`);
	}
	const text = (source.text ?? "").trim();
	if (text) parts.push(`<user>${guard(text.slice(0, MAX_PROMPT_CHARS))}</user>`);
	return parts.join("\n");
}

/** A usable title from the model's reply, or undefined when it holds none. */
export function parseTitle(raw: string): string | undefined {
	const match = raw.match(/<title>([^<\n]*)/);
	if (!match) return undefined;
	let title = match[1]
		.replace(/[\u2010-\u2015]/g, "-")
		.replace(/[\u0000-\u001f\u007f-\u009f\u00a0\u2000-\u200f\u2028-\u202f\u2060-\u2069\u3000]/g, " ")
		.replace(/\s+/g, " ")
		.trim()
		.replace(/^["'`]+|["'`]+$/g, "")
		.replace(/[.!?:;,\s]+$/, "")
		.trim();
	if (/^none\b/i.test(title) || /[{}>]/.test(title) || title.split(" ").length < 2) return undefined;
	if (title.length > MAX_TITLE_CHARS) {
		const cut = title.lastIndexOf(" ", MAX_TITLE_CHARS - 1);
		title = `${title.slice(0, cut).replace(/[.!?:;,\s]+$/, "")}\u2026`;
	}
	return title;
}
