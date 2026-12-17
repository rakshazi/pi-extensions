import { ADDED } from "./added.ts";
import { CLOCK } from "./clock.ts";
import { COMMANDS } from "./commands.ts";
import { BASH_SEQ, ubash } from "./derive/bash.ts";
import type { Ctx } from "./derive/ctx.ts";
import { LIFE_SEQ, life } from "./derive/life.ts";
import { PROMPT_SEQ, prompt } from "./derive/prompt.ts";
import { TOOL_SEQ, tool } from "./derive/tool.ts";
import { AMOUNT_FACTS, TURN_SEQ, settled, shutdown, turn } from "./derive/turn.ts";
import { OUTPUT } from "./output.ts";
import { PATH_FACTS } from "./paths.ts";
import { AGENT, PROMPT } from "./text.ts";
import type { Signal } from "./types.ts";

export { localDay } from "./derive/ctx.ts";
export { AMOUNT_FACTS };

const LEGACY = [
	"prompt", "session.active", "day.active", "comeback", "anniversary",
	"prompt.night", "prompt.dawn", "prompt.weekend", "prompt.image",
	"prompt.polite", "prompt.caps", "prompt.question", "prompt.swear", "prompt.short", "prompt.essay", "roast.caps",
	"tool", "tool.new", "tool.ok", "tool.err", "tool.long", "streak.200", "streak.1000", "roast.error-wall",
	"read.ok", "edit.ok", "roast.edit-loop", "roast.no-read", "search.ok", "web.ok", "delegate.ok", "ask.ok", "memory.write",
	"bash.ok", "roast.command-loop", "test.pass", "test.fail", "test.recovered", "red-green", "first-try",
	"lint.pass", "build.pass", "build.fail", "build.whisper", "commit.ok", "push.ok", "push.friday", "push.night", "pr.ok",
	"turn", "turn.wide", "just-one-thing", "abort", "roast.no-tests", "roast.no-commit", "session.quickie",
	"compact", "fork", "tree", "model.switch", "ubash",
];

const names = (rows: ReadonlyArray<readonly [string, ...unknown[]]>) => rows.map(([f]) => f);

export const FACTS: readonly string[] = [
	...LEGACY,
	...names(COMMANDS), ...names(OUTPUT), ...PATH_FACTS, ...names(ADDED), ...names(CLOCK),
	...names(PROMPT), "prompt.slash", "prompt.skill", ...names(AGENT),
	...PROMPT_SEQ, ...TOOL_SEQ, ...BASH_SEQ, ...TURN_SEQ, ...LIFE_SEQ, ...AMOUNT_FACTS.filter((f) => f !== "write.lines"),
];

// held in memory for one session; hashes stand in for paths, commands and prompts
export interface SessionState {
	counts: Map<string, number>;
	tools: Set<string>;
	pathEdits: Map<string, number>;
	lead: boolean;
	lastTest: "none" | "fail" | "pass";
	failedBeforeEdit: boolean;
	buildFails: number;
	okRun: number;
	errRun: number;
	lastFailHash: string;
	failRun: number;
	fired: Set<string>;
	unlocks: number;
	sessionStart: number;
	prevPromptAt: number;
	promptTimes: number[];
	promptHash: string;
	runStart: number;
	runTurns: number;
	runErrors: number;
	runText: number;
	lastText: boolean;
	ran: Set<string>;
	delegates: number;
	readRun: number;
	editFails: number;
	reads: Map<string, number>;
	writes: Map<string, number>;
	tests: Map<string, { r: "pass" | "fail"; edits: number; runs: number }>;
	editsAtTest: number;
	testFails: number;
	testPasses: number;
	lintFailed: boolean;
	models: string[];
	told: boolean;
}

export interface Env {
	now: Date;
	meta: { firstPromptAt?: number; lastPromptAt?: number; lastActiveDay?: string; dayStreak?: number; daySessions?: string };
}

export function newSession(): SessionState {
	return {
		counts: new Map(), tools: new Set(), pathEdits: new Map(), lead: false, lastTest: "none",
		failedBeforeEdit: false, buildFails: 0, okRun: 0, errRun: 0, lastFailHash: "", failRun: 0, fired: new Set(),
		unlocks: 0, sessionStart: 0, prevPromptAt: 0, promptTimes: [], promptHash: "",
		runStart: 0, runTurns: 0, runErrors: 0, runText: 0, lastText: false, ran: new Set(),
		delegates: 0, readRun: 0, editFails: 0, reads: new Map(), writes: new Map(), tests: new Map(),
		editsAtTest: -1, testFails: 0, testPasses: 0, lintFailed: false, models: [], told: false,
	};
}

export function derive(
	signal: Signal, s: SessionState, env: Env,
): { facts: string[]; amounts: Record<string, number>; meta: Record<string, string> } {
	const facts = new Set<string>();
	const amounts: Record<string, number> = {};
	const c: Ctx = {
		s, env, facts, amounts, meta: {},
		now: env.now.getTime(), hour: env.now.getHours(), day: env.now.getDay(),
		sc: (k) => s.counts.get(k) ?? 0,
		once: (k) => {
			if (s.fired.has(k)) return;
			s.fired.add(k);
			facts.add(k);
		},
		add: (...ks) => {
			for (const k of ks) facts.add(k);
		},
		amount: (k, n) => {
			if (n > 0) amounts[k] = (amounts[k] ?? 0) + n;
		},
	};
	switch (signal.kind) {
		case "prompt": prompt(signal, c); break;
		case "tool": tool(signal, c); break;
		case "ubash": ubash(signal.command, c); break;
		case "turn": turn(signal, c); break;
		case "settled": settled(signal, c); break;
		case "shutdown": shutdown(c); break;
		default: life(signal, c);
	}
	return { facts: [...facts], amounts, meta: c.meta };
}
