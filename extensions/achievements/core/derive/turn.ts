import { agentFacts } from "../text.ts";
import type { Signal } from "../types.ts";
import { type Ctx, HOUR, MINUTE } from "./ctx.ts";

export const TURN_SEQ = [
	"think", "think.big", "think.huge", "stop.error", "turn.fat", "cache.cold", "ctx.half", "ctx.high", "ctx.brim", "turn.huge", "turn.empty", "agent.ack",
	"run.long", "run.epic", "run.saga", "run.30m", "run.2h", "run.8h", "run.blink", "run.clean", "run.mute", "abort.fast", "abort.late",
	"oneshot", "oneshot.epic", "session.empty", "session.long", "session.day",
];
export const AMOUNT_FACTS = ["tokens.out", "tokens.in", "tokens.cache", "cost.micro", "think.chars", "write.lines"];
const CTX: Array<[string, number]> = [["ctx.half", 50], ["ctx.high", 80], ["ctx.brim", 95]];

export function turn(signal: Extract<Signal, { kind: "turn" }>, c: Ctx): void {
	const { s, facts, sc, add, once } = c;
	facts.add("turn");
	if (signal.tools >= 5) facts.add("turn.wide");
	if (s.lead && sc("turn") === 39) facts.add("just-one-thing");

	const blank = signal.text.trim() === "";
	s.runTurns++;
	s.delegates = 0;
	s.lastText = !blank;
	if (!blank) s.runText++;
	add(...agentFacts(signal.text, signal.stop));
	if (s.told && /achievement|trophy|roasted/i.test(signal.text)) add("agent.ack");
	if (signal.thinking > 0) add("think");
	if (signal.thinking >= 10_000) add("think.big");
	if (signal.thinking >= 30_000) add("think.huge");
	c.amount("think.chars", signal.thinking);
	if (signal.stop === "error") add("stop.error");
	const u = signal.usage;
	if (u) {
		c.amount("tokens.out", u.output);
		c.amount("tokens.in", u.input);
		c.amount("tokens.cache", u.cacheRead);
		c.amount("cost.micro", Math.round(u.cost * 1e6));
		if (u.output >= 8000) add("turn.fat");
		if (u.input >= 50_000 && u.cacheRead === 0 && sc("turn") >= 3) add("cache.cold");
	}
	for (const [f, pct] of CTX) if ((signal.contextPct ?? 0) >= pct) once(f);
	if (signal.tools >= 10) add("turn.huge");
	if (signal.tools === 0 && blank && signal.stop === "stop") add("turn.empty");
}

export function settled(signal: Extract<Signal, { kind: "settled" }>, c: Ctx): void {
	const { s, facts, sc, once, add } = c;
	if (signal.aborted) facts.add("abort");
	if (sc("turn") >= 30 && sc("edit.ok") >= 3 && sc("test.pass") + sc("test.fail") === 0) once("roast.no-tests");
	if (sc("edit.ok") >= 50 && sc("commit.ok") === 0) once("roast.no-commit");

	if (s.runStart === 0) return;
	const span = c.now - s.runStart;
	const n = s.runTurns;
	if (n >= 25) add("run.long");
	if (n >= 100) add("run.epic");
	if (n >= 250) add("run.saga");
	if (span >= 30 * MINUTE) add("run.30m");
	if (span >= 2 * HOUR) add("run.2h");
	if (span >= 8 * HOUR) add("run.8h");
	if (span < 3000 && n >= 1) add("run.blink");
	if (n >= 25 && s.runErrors === 0) add("run.clean");
	if (n >= 20 && s.runText === 1 && s.lastText) add("run.mute");
	if (signal.aborted && span <= 5000) add("abort.fast");
	if (signal.aborted && n >= 30) add("abort.late");
	s.runStart = 0;
}

export function shutdown(c: Ctx): void {
	const { s, facts, sc, add } = c;
	if (sc("turn") === 1 && sc("tool") <= 2) facts.add("session.quickie");
	if (sc("prompt") === 0) add("session.empty");
	if (sc("prompt") === 1 && sc("turn") >= 30) add("oneshot");
	if (sc("prompt") === 1 && sc("turn") >= 150) add("oneshot.epic");
	if (s.sessionStart > 0 && c.now - s.sessionStart >= 4 * HOUR) add("session.long");
	if (s.sessionStart > 0 && c.now - s.sessionStart >= 24 * HOUR) add("session.day");
}
