import * as os from "node:os";
import * as path from "node:path";
import { cleanMessage } from "./ansi.ts";

export { cleanMessage };

export const CONFIG_FILE = "whimsical.json";

export type Mode = "plain" | "funny";

export interface ParsedConfig {
	mode?: Mode;
	messages?: string[];
	errors: string[];
}

export interface ResolvedConfig {
	mode: Mode;
	messages: string[];
	configured: boolean;
	errors: string[];
}

/** The Pi agent directory, read per call so a test or a session can move it. */
export function agentDir(): string {
	return process.env.PI_CODING_AGENT_DIR || path.join(os.homedir(), ".pi", "agent");
}

export function configPath(): string {
	return path.join(agentDir(), CONFIG_FILE);
}

export function parseConfig(text: string): ParsedConfig {
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch (error) {
		const detail = cleanMessage(error instanceof Error ? error.message : String(error));
		return { errors: [`${CONFIG_FILE} is not valid JSON: ${detail}`] };
	}
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return { errors: [`${CONFIG_FILE} must be a JSON object`] };
	}

	const record = value as Record<string, unknown>;
	const parsed: ParsedConfig = { errors: [] };

	if ("mode" in record) {
		if (record.mode === "plain" || record.mode === "funny") parsed.mode = record.mode;
		else parsed.errors.push(`${CONFIG_FILE}: mode must be "plain" or "funny"`);
	}

	if ("messages" in record) {
		if (!Array.isArray(record.messages)) {
			parsed.errors.push(`${CONFIG_FILE}: messages must be an array of strings`);
		} else {
			const raw = record.messages;
			const cleaned: string[] = [];
			for (const entry of raw) {
				if (typeof entry !== "string") continue;
				const message = cleanMessage(entry);
				if (message) cleaned.push(message);
			}
			const ignored = raw.length - cleaned.length;
			if (ignored > 0) {
				parsed.errors.push(`${CONFIG_FILE}: ignored ${ignored} message entries that are empty or not strings`);
			}
			parsed.messages = [...new Set(cleaned)];
			if (parsed.messages.length === 0) {
				parsed.errors.push(`${CONFIG_FILE}: messages has no usable strings; messages are off`);
			}
		}
	}

	return parsed;
}

export function resolveConfig(bundled: readonly string[], text: string | undefined): ResolvedConfig {
	if (text === undefined) {
		return { mode: "plain", messages: [...bundled], configured: false, errors: [] };
	}
	const parsed = parseConfig(text);
	return {
		mode: parsed.mode ?? "plain",
		messages: parsed.messages ?? [...bundled],
		configured: true,
		errors: parsed.errors,
	};
}

export function pickMessage(
	pool: readonly string[],
	previous?: string,
	random: () => number = Math.random,
): string | undefined {
	if (pool.length === 0) return undefined;
	if (pool.length === 1) return pool[0];
	const candidates = pool.filter((message) => message !== previous);
	const index = Math.min(candidates.length - 1, Math.floor(random() * candidates.length));
	return candidates[index];
}
