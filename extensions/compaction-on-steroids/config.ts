import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { DEFAULT_MASK_SETTINGS, MASK_KEEP_TOOLS_DEFAULT, type MaskSettings } from "./mask.ts";

export const COMPACTION_PROMPT_KEYS = ["initial", "update", "turnPrefix", "system"] as const;
export type CompactionPromptKey = (typeof COMPACTION_PROMPT_KEYS)[number];
export const BRANCH_PROMPT_KEYS = ["summary"] as const;
export type BranchPromptKey = (typeof BRANCH_PROMPT_KEYS)[number];
export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type ThinkingLevel = (typeof THINKING_LEVELS)[number];

export type PromptSource = "configured" | "bundled";

export interface PromptSlot {
	text: string;
	source: PromptSource;
	path: string;
}

export interface PromptSet {
	initial?: PromptSlot;
	update?: PromptSlot;
	turnPrefix?: PromptSlot;
	system?: PromptSlot;
	branchSummary?: PromptSlot;
}

export const BUNDLED_PROMPT_FILES: Record<keyof PromptSet, string> = {
	initial: "compaction-initial.md",
	update: "compaction-update.md",
	turnPrefix: "compaction-turn-prefix.md",
	system: "summarizer-system.md",
	branchSummary: "branch-summary.md",
};

export interface ModelSelection {
	model?: string;
	thinkingLevel?: ThinkingLevel;
}

export interface NotesSettings {
	thresholdPercent?: number;
}

export interface LoadedConfig {
	prompts: PromptSet;
	model: ModelSelection;
	mask: MaskSettings;
	notes: NotesSettings;
	warnings: string[];
	hasAnyPrompt: boolean;
	hasTakeover: boolean;
}

const COMPACTION_SLOT_TARGET = "the bundled file or Pi's built-in prompt";
const BRANCH_SLOT_TARGET = "the bundled file or Pi's built-in branch summary prompt";

type ReadResult =
	| { kind: "ok"; text: string }
	| { kind: "missing" }
	| { kind: "empty" }
	| { kind: "unreadable"; code: string };

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isThinkingLevel(value: unknown): value is ThinkingLevel {
	return typeof value === "string" && (THINKING_LEVELS as readonly string[]).includes(value);
}

function errorCode(error: unknown): string {
	if (error instanceof Error && "code" in error && typeof error.code === "string") return error.code;
	return error instanceof Error ? error.message : String(error);
}

function readPromptFile(filePath: string): ReadResult {
	let text: string;
	try {
		text = fs.readFileSync(filePath, "utf8");
	} catch (error) {
		const code = errorCode(error);
		return code === "ENOENT" ? { kind: "missing" } : { kind: "unreadable", code };
	}
	return text.trim() ? { kind: "ok", text } : { kind: "empty" };
}

export function resolvePromptPath(value: string, agentDir: string): string {
	if (value === "~") return os.homedir();
	if (value.startsWith("~/")) return path.resolve(os.homedir(), value.slice(2));
	return path.isAbsolute(value) ? value : path.resolve(agentDir, value);
}

export function resolvePromptSlot(
	key: keyof PromptSet,
	configured: unknown,
	agentDir: string,
	bundledDir: string,
): { slot?: PromptSlot; warnings: string[] } {
	const warnings: string[] = [];
	const label = key === "branchSummary" ? '"branchSummary.prompts.summary"' : `"compaction.prompts.${key}"`;
	const target = key === "branchSummary" ? BRANCH_SLOT_TARGET : COMPACTION_SLOT_TARGET;

	if (configured !== undefined) {
		if (typeof configured === "string" && configured.trim()) {
			const filePath = resolvePromptPath(configured, agentDir);
			const read = readPromptFile(filePath);
			if (read.kind === "ok") return { slot: { text: read.text, source: "configured", path: filePath }, warnings };
			if (read.kind === "empty") {
				warnings.push(`compaction-on-steroids: ${label} points at ${filePath}, which is empty; using ${target}.`);
			} else {
				const code = read.kind === "unreadable" ? read.code : "ENOENT";
				warnings.push(
					`compaction-on-steroids: ${label} points at ${filePath}, which cannot be read (${code}); using ${target}.`,
				);
			}
		} else {
			warnings.push(`compaction-on-steroids: ${label} must be a non-empty file path string; using ${target}.`);
		}
	}

	const bundledPath = path.join(bundledDir, BUNDLED_PROMPT_FILES[key]);
	const read = readPromptFile(bundledPath);
	if (read.kind === "ok") return { slot: { text: read.text, source: "bundled", path: bundledPath }, warnings };
	if (read.kind === "empty") {
		warnings.push(
			`compaction-on-steroids: bundled ${BUNDLED_PROMPT_FILES[key]} at ${bundledPath} is empty; using Pi's built-in prompt.`,
		);
	} else if (read.kind === "unreadable") {
		warnings.push(
			`compaction-on-steroids: bundled ${BUNDLED_PROMPT_FILES[key]} at ${bundledPath} cannot be read (${read.code}); using Pi's built-in prompt.`,
		);
	}
	return { warnings };
}

export function nonNegativeInt(value: unknown, fallback: number, label: string, warn: (m: string) => void): number {
	if (value === undefined) return fallback;
	if (typeof value === "number" && Number.isInteger(value) && value >= 0) return value;
	warn(`"${label}" must be a non-negative integer; using ${fallback}.`);
	return fallback;
}

/** Reads `compaction.mask`; masking is on with defaults unless the block turns it off. */
export function resolveMask(
	root: Record<string, unknown>,
	warn: (message: string) => void,
): { settings: MaskSettings; configured: boolean } {
	const settings: MaskSettings = { ...DEFAULT_MASK_SETTINGS, keepTools: [...MASK_KEEP_TOOLS_DEFAULT] };
	const compaction = root.compaction;
	if (!isPlainObject(compaction) || compaction.mask === undefined) return { settings, configured: false };
	const raw = compaction.mask;
	if (raw === false) return { settings: { ...settings, enabled: false }, configured: true };
	if (raw === true) return { settings, configured: true };
	if (!isPlainObject(raw)) {
		warn('"compaction.mask" must be an object or false; masking runs with the defaults.');
		return { settings, configured: true };
	}
	for (const key of Object.keys(raw)) {
		if (!["enabled", "headChars", "keepUnderChars", "alwaysKeepTools"].includes(key)) {
			warn(`unknown key "compaction.mask.${key}"; ignoring it.`);
		}
	}
	if (raw.enabled !== undefined) {
		if (typeof raw.enabled === "boolean") settings.enabled = raw.enabled;
		else warn('"compaction.mask.enabled" must be true or false; masking stays on.');
	}
	settings.headChars = nonNegativeInt(raw.headChars, settings.headChars, "compaction.mask.headChars", warn);
	settings.keepUnderChars = nonNegativeInt(
		raw.keepUnderChars,
		settings.keepUnderChars,
		"compaction.mask.keepUnderChars",
		warn,
	);
	if (settings.headChars >= settings.keepUnderChars) {
		warn(
			`"compaction.mask.headChars" (${settings.headChars}) is at or above "compaction.mask.keepUnderChars" (${settings.keepUnderChars}); results stay whole.`,
		);
	}
	if (raw.alwaysKeepTools !== undefined) {
		if (Array.isArray(raw.alwaysKeepTools)) {
			const names = raw.alwaysKeepTools.filter((value): value is string => typeof value === "string");
			const extra = names.map((name) => name.trim()).filter((name) => name.length > 0);
			if (extra.length !== raw.alwaysKeepTools.length) {
				warn('"compaction.mask.alwaysKeepTools" holds non-string entries; only the string names are used.');
			}
			settings.keepTools = [...new Set([...MASK_KEEP_TOOLS_DEFAULT, ...extra])];
		} else {
			warn('"compaction.mask.alwaysKeepTools" must be an array of tool names; using the built-in list.');
		}
	}
	return { settings, configured: true };
}

/** Reads `compaction.notes`; context notes are off unless a valid threshold is set. */
export function resolveNotes(root: Record<string, unknown>, warn: (message: string) => void): NotesSettings {
	const compaction = root.compaction;
	if (!isPlainObject(compaction) || compaction.notes === undefined) return {};
	const raw = compaction.notes;
	if (!isPlainObject(raw)) {
		warn('"compaction.notes" must be an object; context notes stay off.');
		return {};
	}
	for (const key of Object.keys(raw)) {
		if (key !== "thresholdPercent") {
			warn(`unknown key "compaction.notes.${key}"; ignoring it.`);
		}
	}
	if (raw.thresholdPercent === undefined) {
		warn('"compaction.notes.thresholdPercent" is required to enable context notes; context notes stay off.');
		return {};
	}
	const value = raw.thresholdPercent;
	if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 99) {
		warn('"compaction.notes.thresholdPercent" must be an integer from 1 to 99; context notes stay off.');
		return {};
	}
	return { thresholdPercent: value };
}

export function loadConfig(settings: unknown, agentDir: string, bundledDir: string): LoadedConfig {
	const warnings: string[] = [];
	const warn = (message: string) => {
		warnings.push(`compaction-on-steroids: ${message}`);
	};
	const root = isPlainObject(settings) ? settings : {};
	const prompts: PromptSet = {};
	const model: ModelSelection = {};
	const mask = resolveMask(root, warn);
	if (root.compactionModel !== undefined && root.compactionModel !== false) {
		warn('"compactionModel" is ignored; move model and thinkingLevel under "compaction".');
	}

	let compaction: Record<string, unknown> = {};
	if (root.compaction !== undefined) {
		if (isPlainObject(root.compaction)) compaction = root.compaction;
		else warn('"compaction" must be an object in settings.json; using bundled and built-in prompts.');
	}
	const notes = resolveNotes(root, warn);

	let compactionPrompts: Record<string, unknown> = {};
	if (compaction.prompts !== undefined) {
		if (isPlainObject(compaction.prompts)) compactionPrompts = compaction.prompts;
		else warn('"compaction.prompts" must be an object in settings.json; using bundled and built-in compaction prompts.');
	}

	for (const key of Object.keys(compactionPrompts)) {
		if (!(COMPACTION_PROMPT_KEYS as readonly string[]).includes(key)) {
			warn(`unknown key "compaction.prompts.${key}"; ignoring it.`);
		}
	}

	for (const key of COMPACTION_PROMPT_KEYS) {
		const { slot, warnings: slotWarnings } = resolvePromptSlot(key, compactionPrompts[key], agentDir, bundledDir);
		warnings.push(...slotWarnings);
		if (slot) prompts[key] = slot;
	}

	if (compaction.model !== undefined) {
		const value = typeof compaction.model === "string" ? compaction.model.trim() : "";
		const separator = value.indexOf("/");
		if (separator > 0 && separator < value.length - 1) model.model = value;
		else warn('"compaction.model" must be a non-empty "provider/model" string; using Pi\'s active model.');
	}

	if (compaction.thinkingLevel !== undefined) {
		if (isThinkingLevel(compaction.thinkingLevel)) model.thinkingLevel = compaction.thinkingLevel;
		else warn(
			'"compaction.thinkingLevel" must be one of off, minimal, low, medium, high, xhigh, max; ignoring it.',
		);
	}

	let branchPrompts: Record<string, unknown> = {};
	if (root.branchSummary !== undefined) {
		if (isPlainObject(root.branchSummary)) {
			if (root.branchSummary.prompts !== undefined) {
				if (isPlainObject(root.branchSummary.prompts)) branchPrompts = root.branchSummary.prompts;
				else {
					warn(
						'"branchSummary.prompts" must be an object in settings.json; using the bundled and built-in branch summary prompt.',
					);
				}
			}
		} else {
			warn('"branchSummary" must be an object in settings.json; using the bundled and built-in branch summary prompt.');
		}
	}

	for (const key of Object.keys(branchPrompts)) {
		if (!(BRANCH_PROMPT_KEYS as readonly string[]).includes(key)) {
			warn(`unknown key "branchSummary.prompts.${key}"; ignoring it.`);
		}
	}

	const branch = resolvePromptSlot("branchSummary", branchPrompts.summary, agentDir, bundledDir);
	warnings.push(...branch.warnings);
	if (branch.slot) prompts.branchSummary = branch.slot;

	const hasAnyPrompt = Boolean(
		prompts.initial || prompts.update || prompts.turnPrefix || prompts.system || prompts.branchSummary,
	);
	const hasTakeover = Boolean(
		prompts.initial ||
			prompts.update ||
			prompts.turnPrefix ||
			prompts.system ||
			model.model ||
			model.thinkingLevel ||
			mask.configured,
	);

	if (!hasAnyPrompt) warn("no custom prompts configured and no bundled prompts found; using Pi's built-in prompts.");

	return { prompts, model, mask: mask.settings, notes, warnings, hasAnyPrompt, hasTakeover };
}
