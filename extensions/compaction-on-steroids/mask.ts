/** Tool-result masking for summarization requests: a head plus a note, so narrative reaches the summarizer intact. */

/** Tools whose output cannot be reproduced by re-running the call. */
export const MASK_KEEP_TOOLS_DEFAULT = ["Agent", "get_subagent_result", "ask_user_question", "web_fetch"] as const;

/** The note appended to a masked result, phrased so the summarizer can quote it as a fact. */
export const MASK_NOTE = "more characters omitted; re-run the tool if needed";

/** Below this many characters saved, the note costs more than it gives back. */
const MIN_SAVING = 100;

export interface MaskSettings {
	enabled: boolean;
	/** Characters of a large result kept before the note. */
	headChars: number;
	/** Results at or below this length are kept whole. */
	keepUnderChars: number;
	/** Tool names whose results are always kept whole. */
	keepTools: readonly string[];
}

export const DEFAULT_MASK_SETTINGS: MaskSettings = {
	enabled: true,
	headChars: 300,
	keepUnderChars: 500,
	keepTools: MASK_KEEP_TOOLS_DEFAULT,
};

export interface MaskStats {
	/** Tool results in the messages handed in. */
	results: number;
	/** Results replaced by head plus note. */
	masked: number;
	/** Kept because the result is short enough to keep. */
	keptSmall: number;
	/** Kept because the tool cannot be re-run. */
	keptTool: number;
	/** Kept because the message shape is not a single text block. */
	keptShape: number;
	charsBefore: number;
	charsAfter: number;
}

export function emptyMaskStats(): MaskStats {
	return { results: 0, masked: 0, keptSmall: 0, keptTool: 0, keptShape: 0, charsBefore: 0, charsAfter: 0 };
}

/** One line for the UI, or undefined when nothing was masked. */
export function describeMask(stats: MaskStats): string | undefined {
	if (stats.masked === 0) return undefined;
	const saved = stats.charsBefore - stats.charsAfter;
	const percent = stats.charsBefore === 0 ? 0 : Math.round((saved / stats.charsBefore) * 100);
	return `masked ${stats.masked} of ${stats.results} tool results; result text ${stats.charsBefore} to ${stats.charsAfter} chars (-${percent}%)`;
}

interface TextBlock {
	type: "text";
	text: string;
}

function isTextBlock(value: unknown): value is TextBlock {
	if (typeof value !== "object" || value === null) return false;
	if (!("type" in value) || !("text" in value)) return false;
	return value.type === "text" && typeof value.text === "string";
}

/** Head plus note for a long result, or undefined when masking would not pay for itself. */
export function maskResultText(text: string, settings: MaskSettings): string | undefined {
	if (text.length <= settings.keepUnderChars) return undefined;
	const head = settings.headChars > 0 ? text.slice(0, settings.headChars) : "";
	const omitted = text.length - head.length;
	const note = `[... ${omitted} ${MASK_NOTE}]`;
	const masked = head ? `${head}\n\n${note}` : note;
	if (masked.length + MIN_SAVING >= text.length) return undefined;
	return masked;
}

function maskOne(message: unknown, settings: MaskSettings, stats: MaskStats): unknown {
	if (typeof message !== "object" || message === null || Array.isArray(message)) return message;
	const record = message as Record<string, unknown>;
	if (record.role !== "toolResult") return message;

	stats.results += 1;
	const content = record.content;
	const blocks = Array.isArray(content)
		? content
		: typeof content === "string"
			? [{ type: "text", text: content }]
			: undefined;
	if (blocks === undefined) {
		stats.keptShape += 1;
		return message;
	}
	if (blocks.length !== 1 || !isTextBlock(blocks[0])) {
		stats.keptShape += 1;
		return message;
	}

	const text = blocks[0].text;
	stats.charsBefore += text.length;
	if (settings.keepTools.includes(typeof record.toolName === "string" ? record.toolName : "")) {
		stats.keptTool += 1;
		stats.charsAfter += text.length;
		return message;
	}
	const masked = maskResultText(text, settings);
	if (masked === undefined) {
		stats.keptSmall += 1;
		stats.charsAfter += text.length;
		return message;
	}

	stats.masked += 1;
	stats.charsAfter += masked.length;
	if (Array.isArray(content)) return { ...record, content: [{ ...blocks[0], text: masked }] };
	return { ...record, content: masked };
}

/** Masks every eligible tool result. Returns the same array when nothing changed. */
export function maskMessages(messages: unknown, settings: MaskSettings, stats: MaskStats): unknown {
	if (!settings.enabled || !Array.isArray(messages)) return messages;
	let changed = false;
	const next = messages.map((message) => {
		const masked = maskOne(message, settings, stats);
		if (masked !== message) changed = true;
		return masked;
	});
	return changed ? next : messages;
}

/** Copy of a preparation with summary inputs masked; the caller's object stays untouched. */
export function maskPreparation<T extends object>(
	preparation: T,
	settings: MaskSettings,
): { preparation: T; stats: MaskStats } {
	const stats = emptyMaskStats();
	if (!settings.enabled) return { preparation, stats };
	const source = preparation as Record<string, unknown>;
	let changed = false;
	const next: Record<string, unknown> = { ...source };
	for (const key of ["messagesToSummarize", "turnPrefixMessages"]) {
		const messages = source[key];
		if (!Array.isArray(messages) || messages.length === 0) continue;
		const masked = maskMessages(messages, settings, stats);
		if (masked !== messages) {
			next[key] = masked;
			changed = true;
		}
	}
	return changed ? { preparation: next as T, stats } : { preparation, stats };
}

/** True when the only difference between the two message lists is tool result text. */
export function maskPreservesNarrative(original: unknown, masked: unknown): boolean {
	if (!Array.isArray(original) || !Array.isArray(masked)) return original === masked;
	if (original.length !== masked.length) return false;
	for (let i = 0; i < original.length; i++) {
		const a = original[i];
		const b = masked[i];
		if (typeof a !== "object" || a === null || typeof b !== "object" || b === null) {
			if (a !== b) return false;
			continue;
		}
		const left = a as Record<string, unknown>;
		const right = b as Record<string, unknown>;
		if (left.role !== right.role) return false;
		if (left.role !== "toolResult") {
			if (!sameValue(left.content, right.content)) return false;
			continue;
		}
		if (!sameNonText(left, right)) return false;
	}
	return true;
}

function sameValue(a: unknown, b: unknown): boolean {
	if (a === b) return true;
	if (typeof a === "string" || typeof b === "string") return a === b;
	if (a === null || b === null) return a === b;
	if (typeof a !== "object" || typeof b !== "object") return a === b;
	return JSON.stringify(a) === JSON.stringify(b);
}

function sameNonText(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
	for (const key of Object.keys(a)) {
		if (key === "content") continue;
		if (!sameValue(a[key], b[key])) return false;
	}
	for (const key of Object.keys(b)) {
		if (key === "content") continue;
		if (!(key in a)) return false;
	}
	const left = a.content;
	const right = b.content;
	if (!Array.isArray(left) || !Array.isArray(right)) return left === right;
	if (left.length !== right.length) return false;
	for (let i = 0; i < left.length; i++) {
		const la = left[i] as Record<string, unknown> | undefined;
		const ra = right[i] as Record<string, unknown> | undefined;
		if (typeof la !== "object" || la === null || typeof ra !== "object" || ra === null) {
			if (la !== ra) return false;
			continue;
		}
		if (la.type !== ra.type) return false;
		if (la.type !== "text" && !sameValue(la, ra)) return false;
	}
	return true;
}
