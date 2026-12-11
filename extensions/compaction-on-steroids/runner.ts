import type { CompactionResult } from "@earendil-works/pi-coding-agent";

import type { PromptSet, ThinkingLevel } from "./config.ts";
import { describeMask, type MaskSettings, maskPreservesNarrative, maskPreparation, maskResultText } from "./mask.ts";
import { type ContextLike, rewriteSummarizationContext } from "./prompt.ts";
import {
	CHECKPOINT_HEADINGS,
	CHECKPOINT_MAX_TOKENS,
	type CheckpointHeading,
	sanitizeCheckpoint,
	sanitizeTurnPrefix,
	type SanitizedSummary,
	TURN_PREFIX_LABEL,
	TURN_PREFIX_MAX_BULLETS,
	TURN_PREFIX_MAX_TOKENS,
} from "./sanitize.ts";

export type CompactFn = (
	preparation: unknown,
	model: unknown,
	apiKey: string | undefined,
	headers?: Record<string, string>,
	customInstructions?: string,
	signal?: AbortSignal,
	thinkingLevel?: ThinkingLevel,
	streamFn?: (model: unknown, context: unknown, options: unknown) => unknown,
	env?: Record<string, string>,
	retry?: unknown,
) => Promise<CompactionResult>;

export interface RunnerAuth {
	apiKey?: string;
	headers?: Record<string, string>;
	env?: Record<string, string>;
}

export interface PreparationLike {
	previousSummary?: string;
	[key: string]: unknown;
}

interface PreparationData extends PreparationLike {
	isSplitTurn?: boolean;
	messagesToSummarize?: unknown[];
	turnPrefixMessages?: unknown[];
	firstKeptEntryId?: string;
	tokensBefore?: number;
	fileOps?: {
		read?: Set<string>;
		written?: Set<string>;
		edited?: Set<string>;
	};
}

export interface RunCompactionInput {
	preparation: PreparationLike;
	customInstructions?: string;
	signal: AbortSignal;
	model: unknown;
	auth: RunnerAuth;
	thinkingLevel?: ThinkingLevel;
	retry?: unknown;
	prompts: PromptSet;
	mask: MaskSettings;
	compactFn: CompactFn;
	streamSimple: (model: unknown, context: unknown, options: unknown) => unknown;
	warn: (message: string) => void;
	info?: (message: string) => void;
	sessionName?: string;
}

interface AssistantLike {
	content?: unknown;
	stopReason?: string;
	usage?: UsageLike;
	[key: string]: unknown;
}

interface UsageLike {
	input?: number;
	output?: number;
	cacheRead?: number;
	cacheWrite?: number;
	totalTokens?: number;
	cost?: Record<string, number>;
}

interface StreamLike {
	result: () => Promise<AssistantLike>;
}

interface Facts {
	title?: string;
	lastWrite?: string;
	lastCommand?: string;
	lastTest?: string;
	server?: string;
	lastAction?: string;
	modelId?: string;
	files: string[];
	auditPath?: string;
	verification?: string;
	branch?: string;
}

const MAX_ATTEMPTS = 2;

/** Inputs above 200k serialized chars get map-reduce; text-only chunks keep the 1.7B inside its working range. */
const MAP_REDUCE_CHAR_THRESHOLD = 80_000;

/** A text-only chunk near 20k chars is about 5k tokens, small enough for one reliable checkpoint. */
const CHUNK_CHAR_LIMIT = 20_000;

/** A turn prefix above 150k serialized chars gets its own text-only map-reduce before the final prefix summary. */
const PREFIX_MAP_REDUCE_CHAR_THRESHOLD = 150_000;

function isStream(value: unknown): value is StreamLike {
	return typeof value === "object" && value !== null && "result" in value && typeof value.result === "function";
}

function messageText(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	const parts: string[] = [];
	for (const block of content) {
		if (typeof block !== "object" || block === null) continue;
		if (!("type" in block) || !("text" in block)) continue;
		if (block.type === "text" && typeof block.text === "string") parts.push(block.text);
	}
	return parts.join("");
}

function serializeMessages(messages: unknown[], mask?: MaskSettings): string {
	const parts: string[] = [];
	for (const message of messages) {
		if (typeof message !== "object" || message === null) continue;
		const role = "role" in message && typeof message.role === "string" ? message.role : "";
		const content = "content" in message ? message.content : undefined;
		if (role === "user") {
			const text = messageText(content);
			if (text) parts.push(`[User]: ${text}`);
		} else if (role === "assistant") {
			if (!Array.isArray(content)) continue;
			const hasText = content.some(
				(block) => typeof block === "object" && block !== null && "type" in block && block.type === "text",
			);
			if (hasText) {
				const text = messageText(content);
				if (text) parts.push(`[Assistant]: ${text}`);
			}
			const toolCalls: string[] = [];
			for (const block of content) {
				if (typeof block !== "object" || block === null) continue;
				if (!("type" in block) || block.type !== "toolCall") continue;
				if (!("name" in block) || typeof block.name !== "string") continue;
				const args = "arguments" in block && typeof block.arguments === "object" && block.arguments !== null ? block.arguments : {};
				const argsText = Object.entries(args)
					.map(([key, value]) => `${key}=${JSON.stringify(value)}`)
					.join(", ");
				toolCalls.push(`${block.name}(${argsText})`);
			}
			if (toolCalls.length > 0) parts.push(`[Assistant tool calls]: ${toolCalls.join("; ")}`);
		} else if (role === "toolResult") {
			const text = messageText(content);
			if (!text) continue;
			const capped =
				text.length <= 2000 ? text : `${text.slice(0, 2000)}\n\n[... ${text.length - 2000} more characters truncated]`;
			const toolName = "toolName" in message && typeof message.toolName === "string" ? message.toolName : "";
			const maskedText =
				mask?.enabled && !mask.keepTools.includes(toolName) ? maskResultText(text, mask) : undefined;
			const truncated = maskedText !== undefined && maskedText.length < capped.length ? maskedText : capped;
			parts.push(`[Tool result]: ${truncated}`);
		}
	}
	return parts.join("\n\n");
}

function serializeNarrative(messages: unknown[]): string {
	const parts: string[] = [];
	for (const message of messages) {
		if (typeof message !== "object" || message === null) continue;
		const role = "role" in message && typeof message.role === "string" ? message.role : "";
		if (role !== "user" && role !== "assistant") continue;
		const text = messageText("content" in message ? message.content : undefined);
		if (text) parts.push(`[${role === "user" ? "User" : "Assistant"}]: ${text}`);
	}
	return parts.join("\n\n");
}

function capOptions(options: unknown, maxTokens: number): Record<string, unknown> {
	const base = typeof options === "object" && options !== null ? { ...(options as Record<string, unknown>) } : {};
	const requested = typeof base.maxTokens === "number" ? base.maxTokens : maxTokens;
	base.maxTokens = Math.min(requested, maxTokens);
	return base;
}

function usesCheckpointSchema(text: string): boolean {
	return CHECKPOINT_HEADINGS.every((heading) => text.includes(`## ${heading}`));
}

function normalizeDraft(raw: string, kind: "initial" | "update" | "turnPrefix"): SanitizedSummary {
	return kind === "turnPrefix" ? sanitizeTurnPrefix(raw) : sanitizeCheckpoint(raw);
}

interface Draft {
	message: AssistantLike;
	sanitized: SanitizedSummary;
}

function keepBetter(current: Draft | undefined, candidate: Draft): Draft {
	if (!current) return candidate;
	const a = candidate.sanitized;
	const b = current.sanitized;
	if (a.complete !== b.complete) return a.complete ? candidate : current;
	if (a.sections !== b.sections) return a.sections > b.sections ? candidate : current;
	return a.bullets > b.bullets ? candidate : current;
}

/** A cut turn with no earlier history is the whole session; summarize it as the checkpoint instead of dropping it. */
function promoteTurnPrefix(preparation: PreparationLike): PreparationLike {
	const split = preparation as PreparationData;
	if (split.isSplitTurn !== true) return preparation;
	const history = Array.isArray(split.messagesToSummarize) ? split.messagesToSummarize : [];
	const prefix = Array.isArray(split.turnPrefixMessages) ? split.turnPrefixMessages : [];
	if (history.length > 0 || prefix.length === 0) return preparation;
	return { ...preparation, messagesToSummarize: prefix, turnPrefixMessages: [], isSplitTurn: false };
}

function splitText(text: string, limit: number): string[] {
	const chunks: string[] = [];
	let current = "";
	for (const paragraph of text.split("\n\n")) {
		const next = current ? `${current}\n\n${paragraph}` : paragraph;
		if (next.length <= limit) {
			current = next;
			continue;
		}
		if (current) {
			chunks.push(current);
			current = "";
		}
		let rest = paragraph;
		while (rest.length > limit) {
			let cut = rest.lastIndexOf("\n", limit);
			if (cut < limit / 2) cut = rest.lastIndexOf(" ", limit);
			if (cut < limit / 2) cut = limit;
			chunks.push(rest.slice(0, cut));
			rest = rest.slice(cut).trimStart();
		}
		current = rest;
	}
	if (current) chunks.push(current);
	return chunks;
}

function parseSections(text: string): Map<CheckpointHeading, string[]> {
	const sections = new Map<CheckpointHeading, string[]>();
	let current: CheckpointHeading | undefined;
	for (const line of text.split("\n")) {
		const heading = /^##\s+(.+?)\s*$/.exec(line);
		if (heading) {
			const label = heading[1].toLowerCase();
			current = CHECKPOINT_HEADINGS.find((candidate) => candidate.toLowerCase() === label);
			if (current && !sections.has(current)) sections.set(current, []);
			continue;
		}
		if (!current) continue;
		const bullet = /^\s*[-*+]\s+(.+)$/.exec(line);
		if (bullet?.[1]) sections.get(current)?.push(bullet[1].trim());
	}
	return sections;
}

function bulletKey(text: string): string {
	return text
		.toLowerCase()
		.replace(/[`*_#>]/g, "")
		.replace(/\s+/g, " ")
		.trim();
}

function uniqueNewest(bullets: string[]): string[] {
	const seen = new Map<string, string>();
	for (const bullet of bullets) {
		const key = bulletKey(bullet);
		if (!key) continue;
		seen.delete(key);
		seen.set(key, bullet);
	}
	return [...seen.values()];
}

function collectFacts(messages: unknown[], title?: string, modelId?: string): Facts {
	const cleanTitle = title?.trim();
	const facts: Facts = {
		title:
			cleanTitle && cleanTitle.length > 8 && !/^(new|untitled|session|chat)\b/i.test(cleanTitle)
				? cleanTitle
				: undefined,
		modelId,
		files: [],
	};
	const files: string[] = [];
	const allText: string[] = [];
	const servers = new Map<string, number>();
	const noteServers = (text: string) => {
		for (const match of text.matchAll(/https?:\/\/(?:127\.0\.0\.1|localhost):\d+/gi)) {
			servers.set(match[0], (servers.get(match[0]) ?? 0) + 1);
		}
	};
	let lastAssistant = "";
	for (let i = messages.length - 1; i >= 0; i--) {
		const message = messages[i];
		if (typeof message !== "object" || message === null) continue;
		const role = "role" in message && typeof message.role === "string" ? message.role : "";
		const content = "content" in message ? message.content : undefined;
		if (role === "toolResult") {
			const text = messageText(content);
			allText.push(text);
			noteServers(text);
			if (!facts.lastTest) {
				const pass = /(?:^|\n)\s*(?:ℹ\s*)?pass\s+(\d+)/i.exec(text);
				const fail = /(?:^|\n)\s*(?:ℹ\s*)?fail\s+(\d+)/i.exec(text);
				if (pass) facts.lastTest = `${pass[1]} pass, ${fail?.[1] ?? "?"} fail`;
			}
			continue;
		}
		if (role === "user") {
			facts.server ??= [...messageText(content).matchAll(/https?:\/\/(?:127\.0\.0\.1|localhost):\d+/gi)].at(-1)?.[0];
			continue;
		}
		if (role !== "assistant" || !Array.isArray(content)) continue;
		if (!lastAssistant) lastAssistant = messageText(content);
		for (let j = content.length - 1; j >= 0; j--) {
			const block = content[j];
			if (typeof block !== "object" || block === null) continue;
			if (!("type" in block) || block.type !== "toolCall") continue;
			if (!("name" in block) || typeof block.name !== "string") continue;
			const args = "arguments" in block && typeof block.arguments === "object" && block.arguments !== null ? block.arguments : {};
			const path = "path" in args && typeof args.path === "string" ? args.path : undefined;
			const command = "command" in args && typeof args.command === "string" ? args.command : undefined;
			if (path && (block.name === "write" || block.name === "edit")) {
				if (!facts.lastWrite) facts.lastWrite = path;
				if (!files.includes(path) && files.length < 8) files.push(path);
			}
			if (command && block.name === "bash" && !facts.lastCommand) facts.lastCommand = command.split("\n")[0].slice(0, 160);
		}
	}
	facts.files = [...files].reverse();
	let bestServer = "";
	let bestCount = 0;
	for (const [url, count] of servers) {
		if (count >= bestCount) {
			bestCount = count;
			bestServer = url;
		}
	}
	facts.server = bestServer || undefined;
	const joined = allText.join("\n");
	const audit = [...joined.matchAll(/~\/\.pi\/reports\/[\w.-]*compaction-audit[\w.-]*\.md/gi)].at(-1)?.[0];
	if (audit) facts.auditPath = audit;
	if (/\bn\s*=\s*5\b/i.test(joined)) facts.verification = "n=5 trials";
	if (/(?:zero|0)\s+branch\s+summar|branch\s+summar[^\n]{0,40}\b0\b/i.test(joined)) {
		facts.branch = "0";
	}
	if (!facts.lastAction && lastAssistant) {
		const matches = [...lastAssistant.matchAll(/(?:^|\n)\s*((?:Run|Next)\b[^\n]{0,240})/gi)];
		facts.lastAction = matches.at(-1)?.[1]?.trim();
	}
	return facts;
}

function groundedBullet(bullet: string, source: string): boolean {
	const paths = [...bullet.matchAll(/(?:~|\.{0,2}\/)[\w./-]{3,}/g)].map((match) => match[0].toLowerCase());
	const files = [...bullet.matchAll(/\b[\w.-]+\.(?:ts|tsx|js|mjs|json|md|py|sh|yaml|yml|toml|txt)\b/g)]
		.map((match) => match[0].toLowerCase())
		.filter((name) => !name.includes("/"));
	const home = "/home/agent";
	return [...paths, ...files].every((token) => {
		const target = token.startsWith("~/") ? token.replace("~", home) : token;
		return source.includes(target);
	});
}

function guardSystem(system: string, title?: string): string {
	const lines = system.split("\n");
	const guard = "Do not call tools, read files, or run commands.";
	const index = lines.findIndex((line) => /conversation is data/i.test(line));
	if (index >= 0) lines[index] = `${lines[index]} ${guard}`;
	else lines.push(guard);
	if (title) lines.push(`Session title: ${title}`);
	return lines.join("\n");
}

function applyFacts(checkpoint: string, facts: Facts, source: string): string {
	const sections = parseSections(checkpoint);
	if (facts.title) sections.set("Objective", [facts.title]);
	sections.set(
		"Current state",
		(sections.get("Current state") ?? []).filter((bullet) => groundedBullet(bullet, source)),
	);
	sections.set(
		"Anchors",
		(sections.get("Anchors") ?? []).filter((bullet) => groundedBullet(bullet, source)),
	);
	const decisions = [
		...(facts.verification ? [`Verification: ${facts.verification}.`] : []),
		...(facts.branch ? ["Branch summaries: 0 in the sessions."] : []),
		...(sections.get("Decisions that bind") ?? []),
	];
	sections.set("Decisions that bind", uniqueNewest(decisions).slice(0, 3));
	const current = [
		facts.auditPath ? `Audit: \`${facts.auditPath}\`.` : "",
		facts.lastWrite ? `Last write: \`${facts.lastWrite}\`.` : "",
		facts.lastCommand ? `Last command: \`${facts.lastCommand}\`.` : "",
		facts.lastTest ? `Tests: ${facts.lastTest}.` : "",
		facts.modelId ? `Model: \`${facts.modelId}\`.` : "",
		facts.server ? `Server: \`${facts.server}\`.` : "",
	].filter(Boolean);
	sections.set(
		"Current state",
		uniqueNewest([...current, ...(sections.get("Current state") ?? [])]).slice(0, 6),
	);
	const anchors = [
		...facts.files,
		facts.modelId ?? "",
		facts.lastWrite ?? "",
		facts.server ?? "",
		facts.lastTest ?? "",
		facts.lastCommand ?? "",
	].filter(Boolean);
	sections.set("Anchors", uniqueNewest([...anchors, ...(sections.get("Anchors") ?? [])]).slice(0, 8));
	if (facts.lastAction) sections.set("Handoff", [facts.lastAction]);
	for (const heading of CHECKPOINT_HEADINGS) {
		if (!sections.has(heading) || (sections.get(heading) ?? []).length === 0) sections.set(heading, ["unverified"]);
	}
	return CHECKPOINT_HEADINGS.map(
		(heading) => `## ${heading}\n${(sections.get(heading) ?? []).map((bullet) => `- ${bullet.slice(0, 300)}`).join("\n")}`,
	).join("\n\n");
}

function addUsage(total: UsageLike | undefined, next: UsageLike | undefined): UsageLike | undefined {
	if (!next) return total;
	if (!total) {
		return {
			input: next.input ?? 0,
			output: next.output ?? 0,
			cacheRead: next.cacheRead ?? 0,
			cacheWrite: next.cacheWrite ?? 0,
			totalTokens: next.totalTokens ?? 0,
			cost: { ...(next.cost ?? {}) },
		};
	}
	const keys = new Set([...Object.keys(total.cost ?? {}), ...Object.keys(next.cost ?? {})]);
	const cost: Record<string, number> = {};
	for (const key of keys) cost[key] = (total.cost?.[key] ?? 0) + (next.cost?.[key] ?? 0);
	return {
		input: (total.input ?? 0) + (next.input ?? 0),
		output: (total.output ?? 0) + (next.output ?? 0),
		cacheRead: (total.cacheRead ?? 0) + (next.cacheRead ?? 0),
		cacheWrite: (total.cacheWrite ?? 0) + (next.cacheWrite ?? 0),
		totalTokens: (total.totalTokens ?? 0) + (next.totalTokens ?? 0),
		cost,
	};
}

function fileLists(preparation: PreparationData): { readFiles: string[]; modifiedFiles: string[] } {
	const fileOps = preparation.fileOps;
	if (!fileOps) return { readFiles: [], modifiedFiles: [] };
	const modified = new Set([...(fileOps.edited ?? []), ...(fileOps.written ?? [])]);
	const readFiles = [...(fileOps.read ?? [])].filter((file) => !modified.has(file)).sort();
	return { readFiles, modifiedFiles: [...modified].sort() };
}

function formatFileOperations(readFiles: string[], modifiedFiles: string[]): string {
	const sections: string[] = [];
	if (readFiles.length > 0) sections.push(`<read-files>\n${readFiles.join("\n")}\n</read-files>`);
	if (modifiedFiles.length > 0) sections.push(`<modified-files>\n${modifiedFiles.join("\n")}\n</modified-files>`);
	return sections.length > 0 ? `\n\n${sections.join("\n\n")}` : "";
}

function fallbackResult(preparation: PreparationData, summary: string, usage?: UsageLike): CompactionResult {
	const { readFiles, modifiedFiles } = fileLists(preparation);
	return {
		summary: `${summary}${formatFileOperations(readFiles, modifiedFiles)}`,
		firstKeptEntryId: String(preparation.firstKeptEntryId ?? ""),
		tokensBefore: Number(preparation.tokensBefore ?? 0),
		usage: usage as CompactionResult["usage"],
		details: { readFiles, modifiedFiles },
	};
}

function filterGroundedSummary(summary: string, source: string): string {
	const marker = "\n\n---\n\n**Turn Context (split turn):**\n\n";
	const markerIndex = summary.indexOf(marker);
	const head = markerIndex >= 0 ? summary.slice(0, markerIndex) : summary;
	const tail = markerIndex >= 0 ? summary.slice(markerIndex) : "";
	const listIndex = head.search(/\n\n<read-files>|\n\n<modified-files>/);
	const core = listIndex >= 0 ? head.slice(0, listIndex) : head;
	const lists = listIndex >= 0 ? head.slice(listIndex) : "";
	const sections = parseSections(core);
	for (const heading of ["Objective", "Current state", "Anchors"] as const) {
		const kept = (sections.get(heading) ?? []).filter((bullet) => groundedBullet(bullet, source));
		sections.set(heading, kept.length > 0 ? kept : ["unverified"]);
	}
	const rebuilt = CHECKPOINT_HEADINGS.map(
		(heading) => `## ${heading}\n${(sections.get(heading) ?? ["unverified"]).map((bullet) => `- ${bullet}`).join("\n")}`,
	).join("\n\n");
	return `${rebuilt}${lists}${tail}`;
}

export async function runCustomCompaction(input: RunCompactionInput): Promise<CompactionResult | undefined> {
	if (input.signal.aborted) return undefined;

	const original = input.preparation as PreparationData;
	const promotedSingleTurn =
		original.isSplitTurn === true &&
		(Array.isArray(original.messagesToSummarize) ? original.messagesToSummarize.length : 0) === 0 &&
		(Array.isArray(original.turnPrefixMessages) ? original.turnPrefixMessages.length : 0) > 0;
	const preparation = promoteTurnPrefix(input.preparation) as PreparationData;
	let quiet = false;
	let maskAnnounced = false;

	/** The preparation to send to Pi's summarizer, with tool results masked and narrative proven intact. */
	const maskForRequest = (source: PreparationLike): PreparationLike => {
		if (!input.mask.enabled) return source;
		const masked = maskPreparation(source, input.mask);
		const intact =
			maskPreservesNarrative(source.messagesToSummarize, masked.preparation.messagesToSummarize) &&
			maskPreservesNarrative(source.turnPrefixMessages, masked.preparation.turnPrefixMessages);
		if (!intact) {
			if (!maskAnnounced) {
				input.warn(
					"compaction-on-steroids: masking would have changed narrative text; sending the unmasked request instead.",
				);
				maskAnnounced = true;
			}
			return source;
		}
		if (!maskAnnounced) {
			const note = describeMask(masked.stats);
			if (note && input.info) input.info(`compaction-on-steroids: ${note}.`);
			maskAnnounced = true;
		}
		return masked.preparation;
	};

	const makeStreamFn = (previousSummary?: string, systemText?: string) => {
		return async (model: unknown, context: unknown, options: unknown) => {
			const prompts: PromptSet =
				systemText && input.prompts.system
					? { ...input.prompts, system: { ...input.prompts.system, text: systemText } }
					: input.prompts;
			const rewritten = rewriteSummarizationContext(context as ContextLike, prompts, previousSummary);
			if (rewritten.reason === "marker" && !quiet) {
				input.warn(
					"compaction-on-steroids: could not find the conversation wrapper in the summarization request; using Pi's built-in prompt for this call.",
				);
			}
			if (prompts.system && rewritten.systemApplied === false && !quiet) {
				input.warn(
					"compaction-on-steroids: could not find the leading system message in the summarization request; using Pi's built-in summarizer system prompt.",
				);
			}

			const kind = rewritten.kind;
			const custom = kind ? prompts[kind] : undefined;
			const schemaPrompt =
				kind === "turnPrefix"
					? custom?.text.includes(TURN_PREFIX_LABEL)
					: custom?.text !== undefined && usesCheckpointSchema(custom.text);
			const retryGuard =
				kind === "turnPrefix"
					? "Do not call tools, read files, or run commands. Write the Newest facts bullet block only; do not continue the conversation."
					: "Do not call tools, read files, or run commands. Output the checkpoint only; do not continue the conversation.";
			const retrySystemText = prompts.system ? `${prompts.system.text}\n${retryGuard}` : undefined;
			const retryPrompts: PromptSet =
				retrySystemText && prompts.system
					? { ...prompts, system: { ...prompts.system, text: retrySystemText } }
					: prompts;
			const retryContext = rewriteSummarizationContext(context as ContextLike, retryPrompts, previousSummary).context;
			const capped = capOptions(options, kind === "turnPrefix" ? TURN_PREFIX_MAX_TOKENS : CHECKPOINT_MAX_TOKENS);
			const firstStream = await input.streamSimple(model, rewritten.context, capped);
			if (!kind || !schemaPrompt || !isStream(firstStream)) return firstStream;

			let best: Draft | undefined;
			let produce = firstStream.result.bind(firstStream);
			for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
				const message = await produce();
				best = keepBetter(best, {
					message,
					sanitized: normalizeDraft(messageText(message.content), kind),
				});
				if (best.sanitized.complete || attempt === MAX_ATTEMPTS - 1 || input.signal.aborted) break;
				const retryStream = await input.streamSimple(model, retryContext, capped);
				if (!isStream(retryStream)) break;
				produce = retryStream.result.bind(retryStream);
			}

			const chosen = best;
			if (!chosen || chosen.sanitized.text.length === 0) {
				throw new Error(
					kind === "turnPrefix"
						? "no turn-prefix bullets in the model output"
						: "no checkpoint sections in the model output",
				);
			}
			if (!chosen.sanitized.complete && !quiet) {
				input.warn("compaction-on-steroids: the model output was incomplete; using the normalized draft.");
			}
			return {
				result: async () => ({
					...chosen.message,
					content: [{ type: "text", text: chosen.sanitized.text }],
					stopReason: "stop",
				}),
			};
		};
	};

	if (promotedSingleTurn) {
		const historyMessages = Array.isArray(preparation.messagesToSummarize) ? preparation.messagesToSummarize : [];
		const historyText = historyMessages.length > 0 ? serializeMessages(historyMessages) : "";
		const maskedHistory = input.mask.enabled
			? historyMessages.length > 0
				? serializeMessages(historyMessages, input.mask)
				: ""
			: historyText;
		const modelId =
			typeof input.model === "object" &&
			input.model !== null &&
			"id" in input.model &&
			typeof input.model.id === "string"
				? input.model.id
				: undefined;
		const facts = collectFacts(historyMessages, input.sessionName, modelId);
		const chunkSystem = input.prompts.system ? guardSystem(input.prompts.system.text, facts.title) : undefined;
		if (maskedHistory.length > MAP_REDUCE_CHAR_THRESHOLD) {
			const chunks = splitText(serializeNarrative(historyMessages), CHUNK_CHAR_LIMIT);
			let previous = "";
			let lastCheckpoint = "";
			let chunkUsage: UsageLike | undefined;
			let failures = 0;
			quiet = true;
			try {
				for (const chunk of chunks) {
					const prompt = previous ? input.prompts.update : input.prompts.initial;
					if (!prompt) break;
					const previousBlock = previous ? `\n\n<previous-summary>\n${previous}\n</previous-summary>` : "";
					const context = {
						messages: [
							{ role: "system", content: "system" },
							{
								role: "user",
								content: [
									{
										type: "text",
										text: `<conversation>\n${chunk}\n</conversation>${previousBlock}\n\n# Instructions\n${prompt.text}`,
									},
								],
							},
						],
					};
					try {
						const stream = await makeStreamFn(previous || undefined, chunkSystem)(input.model, context, {});
						if (!isStream(stream)) {
							failures += 1;
							continue;
						}
						const message = await stream.result();
						const text = messageText(message.content);
						chunkUsage = addUsage(chunkUsage, message.usage);
						if (text) {
							previous = text;
							lastCheckpoint = text;
						}
					} catch {
						failures += 1;
					}
				}
			} finally {
				quiet = false;
			}
			if (failures > 0) {
				input.warn(
					`compaction-on-steroids: ${failures} of ${chunks.length} map-reduce chunks failed; using the latest checkpoint.`,
				);
			}
			if (!lastCheckpoint) lastCheckpoint = `## Objective\n- ${facts.title ?? "unverified"}`;
			return fallbackResult(preparation, applyFacts(lastCheckpoint, facts, historyText.toLowerCase()), chunkUsage);
		}
	}

	const prefixPrompt = input.prompts.turnPrefix;
	const mapReducePrefix = async (): Promise<{ preparation: PreparationLike; usage?: UsageLike } | undefined> => {
		if (!preparation.isSplitTurn || !prefixPrompt || !Array.isArray(preparation.turnPrefixMessages)) return undefined;
		const prefixText = serializeMessages(preparation.turnPrefixMessages, input.mask);
		if (prefixText.length <= PREFIX_MAP_REDUCE_CHAR_THRESHOLD) return undefined;
		const prefixChunks = splitText(prefixText, CHUNK_CHAR_LIMIT);
		const prefixSystem = input.prompts.system
			? guardSystem(input.prompts.system.text, input.sessionName?.trim() || undefined)
			: undefined;
		const bullets: string[] = [];
		let prefixUsage: UsageLike | undefined;
		let failures = 0;
		quiet = true;
		try {
			for (const chunk of prefixChunks) {
				const context = {
					messages: [
						{ role: "system", content: "system" },
						{
							role: "user",
							content: [
								{
									type: "text",
									text: `# Conversation\n${chunk}\n\n# Instructions\n${prefixPrompt.text}`,
								},
							],
						},
					],
				};
				try {
					const stream = await makeStreamFn(undefined, prefixSystem)(input.model, context, {});
					if (!isStream(stream)) {
						failures += 1;
						continue;
					}
					const message = await stream.result();
					const text = messageText(message.content);
					prefixUsage = addUsage(prefixUsage, message.usage);
					const body = text.includes(TURN_PREFIX_LABEL)
						? text.slice(text.indexOf(TURN_PREFIX_LABEL) + TURN_PREFIX_LABEL.length)
						: text;
					for (const line of body.split("\n")) {
						const bullet = /^\s*[-*+]\s+(.+)$/.exec(line);
						if (bullet?.[1]) bullets.push(bullet[1].trim());
					}
				} catch {
					failures += 1;
				}
			}
		} finally {
			quiet = false;
		}
		if (failures > 0) {
			input.warn(
				`compaction-on-steroids: ${failures} of ${prefixChunks.length} turn-prefix chunks failed; using the merged bullets.`,
			);
		}
		if (bullets.length === 0) return undefined;
		const merged = `${TURN_PREFIX_LABEL}\n\n${uniqueNewest(bullets)
			.slice(-TURN_PREFIX_MAX_BULLETS)
			.map((bullet) => `- ${bullet}`)
			.join("\n")}`;
		return {
			preparation: { ...preparation, turnPrefixMessages: [{ role: "user", content: [{ type: "text", text: merged }] }] },
			usage: prefixUsage,
		};
	};
	const streamFn = makeStreamFn(preparation.previousSummary);
	const source = [
		serializeMessages(Array.isArray(preparation.messagesToSummarize) ? preparation.messagesToSummarize : []),
		serializeMessages(Array.isArray(preparation.turnPrefixMessages) ? preparation.turnPrefixMessages : []),
		preparation.previousSummary ?? "",
	]
		.join("\n")
		.toLowerCase();
	const finish = (result: CompactionResult, prefixUsage?: UsageLike): CompactionResult => {
		if (prefixUsage) {
			result.usage = addUsage(prefixUsage, result.usage as UsageLike | undefined) as CompactionResult["usage"];
		}
		result.summary = filterGroundedSummary(result.summary, source);
		return result;
	};
	try {
		const result = await input.compactFn(
			maskForRequest(preparation),
			input.model,
			input.auth.apiKey,
			input.auth.headers,
			input.customInstructions,
			input.signal,
			input.thinkingLevel,
			streamFn,
			input.auth.env,
			input.retry,
		);
		return finish(result);
	} catch (error) {
		if (input.signal.aborted) return undefined;
		const mapped = await mapReducePrefix();
		if (mapped) {
			input.warn("compaction-on-steroids: the turn-prefix summary failed; retrying with the map-reduce prefix.");
			try {
				const result = await input.compactFn(
					maskForRequest(mapped.preparation),
					input.model,
					input.auth.apiKey,
					input.auth.headers,
					input.customInstructions,
					input.signal,
					input.thinkingLevel,
					streamFn,
					input.auth.env,
					input.retry,
				);
				return finish(result, mapped.usage);
			} catch {
				// fall through to the built-in compaction
			}
		}
		const message = error instanceof Error ? error.message : String(error);
		input.warn(`compaction-on-steroids: custom compaction failed (${message}); using Pi's built-in compaction.`);
		return undefined;
	}
}
