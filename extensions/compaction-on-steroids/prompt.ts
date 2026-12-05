import type { PromptSet } from "./config.ts";

export const TURN_PREFIX_MARKER = "\n# Instructions\n";
export const CONVERSATION_START = "<conversation>\n";
export const CONVERSATION_END = "</conversation>";
export const PREVIOUS_END = "</previous-summary>";
export const ADDITIONAL_FOCUS = "\n\nAdditional focus: ";

export type SummarizationKind = "initial" | "update" | "turnPrefix";

export interface MessageLike {
	role: string;
	content: unknown;
	[key: string]: unknown;
}

export interface ContextLike {
	messages: MessageLike[];
	[key: string]: unknown;
}

export interface RewriteResult {
	context: ContextLike;
	kind?: SummarizationKind;
	applied: boolean;
	systemApplied?: boolean;
	reason?: "empty" | "no-prompt" | "marker";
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

function messageText(content: unknown): string | undefined {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return undefined;
	for (let i = content.length - 1; i >= 0; i--) {
		if (isTextBlock(content[i])) return content[i].text;
	}
	return undefined;
}

export function detectSummarizationKind(text: string, previousSummary?: string): SummarizationKind | undefined {
	if (text.startsWith("# Conversation\n")) return "turnPrefix";
	if (previousSummary && previousSummary.trim()) return "update";
	if (text.startsWith(CONVERSATION_START) || text.includes(CONVERSATION_END)) return "initial";
	return undefined;
}

export function extractAdditionalFocus(text: string, fromIndex: number): string | undefined {
	const index = text.indexOf(ADDITIONAL_FOCUS, fromIndex);
	if (index === -1) return undefined;
	const focus = text.slice(index + ADDITIONAL_FOCUS.length);
	return focus.trim() ? focus : undefined;
}

function replaceInstructions(text: string, kind: SummarizationKind, custom: string): string | undefined {
	let markerEnd: number;
	if (kind === "initial") {
		markerEnd = text.lastIndexOf(CONVERSATION_END);
		if (markerEnd === -1) return undefined;
		markerEnd += CONVERSATION_END.length;
	} else if (kind === "update") {
		markerEnd = text.lastIndexOf(PREVIOUS_END);
		if (markerEnd === -1) return undefined;
		markerEnd += PREVIOUS_END.length;
	} else {
		markerEnd = text.lastIndexOf(TURN_PREFIX_MARKER);
		if (markerEnd === -1) return undefined;
		markerEnd += TURN_PREFIX_MARKER.length;
	}
	const focus = extractAdditionalFocus(text, markerEnd);
	const separator = kind === "turnPrefix" ? "" : "\n\n";
	return `${text.slice(0, markerEnd)}${separator}${custom}${focus ? ADDITIONAL_FOCUS + focus : ""}`;
}

function replaceMessageText(content: unknown, replacement: string): unknown {
	if (typeof content === "string") return replacement;
	if (!Array.isArray(content)) return content;
	const blocks = [...content];
	for (let i = blocks.length - 1; i >= 0; i--) {
		const block = blocks[i];
		if (!isTextBlock(block)) continue;
		blocks[i] = { ...block, text: replacement };
		break;
	}
	return blocks;
}

export function replaceLeadingSystemMessage(
	context: ContextLike,
	replacement: string,
): { context: ContextLike; replaced: boolean } {
	const index = context.messages.findIndex((message) => message.role === "system");
	if (index === -1) return { context, replaced: false };
	const message = context.messages[index];
	if (typeof message.content !== "string") return { context, replaced: false };
	const messages = [...context.messages];
	messages[index] = { ...message, content: replacement };
	return { context: { ...context, messages }, replaced: true };
}

export function rewriteSummarizationContext(
	context: ContextLike,
	prompts: PromptSet,
	previousSummary?: string,
): RewriteResult {
	let userIndex = -1;
	for (let i = context.messages.length - 1; i >= 0; i--) {
		if (context.messages[i]?.role === "user") {
			userIndex = i;
			break;
		}
	}
	const message = userIndex === -1 ? undefined : context.messages[userIndex];
	const text = message ? messageText(message.content) : undefined;
	if (message === undefined || text === undefined) return { context, applied: false, reason: "empty" };

	const kind = detectSummarizationKind(text, previousSummary);
	const custom = kind ? prompts[kind]?.text : undefined;
	const rewritten = kind && custom !== undefined ? replaceInstructions(text, kind, custom) : undefined;

	let next = context;
	let applied = false;
	if (kind && rewritten !== undefined) {
		const messages = [...context.messages];
		messages[userIndex] = { ...message, content: replaceMessageText(message.content, rewritten) };
		next = { ...context, messages };
		applied = true;
	}

	let systemApplied: boolean | undefined;
	if (prompts.system) {
		const system = replaceLeadingSystemMessage(next, prompts.system.text);
		next = system.context;
		systemApplied = system.replaced;
		applied = applied || system.replaced;
	}

	if (applied) return { context: next, kind, applied: true, systemApplied };
	const reason = kind && custom !== undefined ? "marker" : "no-prompt";
	return { context: next, kind, applied: false, systemApplied, reason };
}
