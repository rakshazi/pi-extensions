// Long-sleep gate logic: which bash command parks the turn, which session may do it, which marker earns one pass.

export const LIMIT_SECONDS = 30;

const UNIT_SECONDS: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400 };
const DURATION = /(\d+(?:\.\d*)?|\.\d+)\s*([smhd])?/gi;
const ARG_END = /[;&|\n()<>{}`]/;
const SLEEP = /\bsleep\b/g;

export type Sleep = { seconds: number; snippet: string };

// Operands after one sleep add up the way coreutils adds them, so "1m 30s" and "1m30s" both land.
function operandSeconds(args: string): number {
	let total = 0;
	for (const match of args.matchAll(DURATION)) {
		const unit = (match[2] ?? "s").toLowerCase();
		total += Number(match[1]) * UNIT_SECONDS[unit];
	}
	return total;
}

/** The longest sleep that runs past `limit`, or undefined when every one in the command is short enough. */
export function longSleep(command: string, limit = LIMIT_SECONDS): Sleep | undefined {
	let worst: Sleep | undefined;
	for (const match of command.matchAll(SLEEP)) {
		const rest = command.slice((match.index ?? 0) + match[0].length);
		const end = rest.search(ARG_END);
		const args = end === -1 ? rest : rest.slice(0, end);
		const seconds = operandSeconds(args);
		if (seconds > limit && (worst === undefined || seconds > worst.seconds)) {
			worst = { seconds, snippet: `sleep${args}`.trim() };
		}
	}
	return worst;
}

/** The subagent test: a stamped parent session, or no session file at all for the in-memory nested ones. */
export function isSubagent(
	header: { parentSession?: string } | null | undefined,
	sessionFile: string | null | undefined,
): boolean {
	return Boolean(header?.parentSession) || !sessionFile;
}

// Earned bypass: a fresh marker in the transcript lets one long sleep through.
export const MARKER = /i deliberately park my own turn for over 30 seconds because:\s*\S/i;

export function countMarkers(messages: unknown[]): number {
	let found = 0;
	for (const message of messages) {
		if (!message || typeof message !== "object" || !("role" in message) || !("content" in message)) continue;
		if (message.role !== "assistant") continue;
		const content = message.content;
		if (!Array.isArray(content)) continue;
		for (const chunk of content) {
			if (chunk && typeof chunk === "object" && "text" in chunk && typeof chunk.text === "string" && MARKER.test(chunk.text)) {
				found++;
			}
		}
	}
	return found;
}
