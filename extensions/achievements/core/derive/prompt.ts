import { analyzePrompt } from "../classify.ts";
import { clockFacts } from "../clock.ts";
import { promptFacts } from "../text.ts";
import type { Signal } from "../types.ts";
import { type Ctx, DAY, HOUR, MINUTE, localDay, sha1 } from "./ctx.ts";

export const PROMPT_SEQ = ["prompt.steer", "prompt.dup", "prompt.rapid", "prompt.idle", "prompt.overnight", "day.sessions5", "streak.day3", "streak.day7", "streak.day30", "streak.day100"];
const STREAKS = [3, 7, 30, 100];

export function prompt(signal: Extract<Signal, { kind: "prompt" }>, c: Ctx): void {
	const { s, env, facts, meta, sc, hour, day, now } = c;
	const p = analyzePrompt(signal.text);
	const first = sc("prompt") === 0;
	facts.add("prompt");
	if (first) {
		facts.add("session.active");
		s.lead = p.lead;
	}
	const today = localDay(env.now);
	if (today !== env.meta.lastActiveDay) facts.add("day.active");
	if (env.meta.lastPromptAt !== undefined && now - env.meta.lastPromptAt >= 14 * DAY) facts.add("comeback");
	if (env.meta.firstPromptAt !== undefined && now - env.meta.firstPromptAt >= 365 * DAY) facts.add("anniversary");
	if (hour <= 4) facts.add("prompt.night");
	if (hour === 5 || hour === 6) facts.add("prompt.dawn");
	if (day === 0 || day === 6) facts.add("prompt.weekend");
	if (signal.images > 0) facts.add("prompt.image");
	if (!p.slash) {
		if (p.polite) facts.add("prompt.polite");
		if (p.caps) facts.add("prompt.caps");
		if (p.question) facts.add("prompt.question");
		if (p.swear) facts.add("prompt.swear");
		if (p.words <= 2) facts.add("prompt.short");
		if (p.words >= 1000) facts.add("prompt.essay");
		if (p.caps && sc("prompt.caps") === 2) facts.add("roast.caps");
	}
	meta.lastPromptAt = String(now);
	meta.lastActiveDay = today;
	if (env.meta.firstPromptAt === undefined) meta.firstPromptAt = String(now);

	c.add(...promptFacts(signal.text), ...clockFacts(env.now));
	if (signal.streaming) facts.add("prompt.steer");
	const hash = sha1(signal.text.trim());
	if (hash === s.promptHash) facts.add("prompt.dup");
	s.promptHash = hash;
	s.promptTimes = [...s.promptTimes, now].slice(-3);
	if (s.promptTimes.length === 3 && now - s.promptTimes[0] <= MINUTE) facts.add("prompt.rapid");
	if (s.prevPromptAt > 0 && now - s.prevPromptAt >= HOUR) facts.add("prompt.idle");
	if (s.prevPromptAt > 0 && now - s.prevPromptAt >= 8 * HOUR) facts.add("prompt.overnight");
	s.prevPromptAt = now;
	Object.assign(s, { runStart: now, runTurns: 0, runErrors: 0, runText: 0, lastText: false });
	s.ran.clear();

	if (first) {
		s.sessionStart = now;
		const [d, n] = (env.meta.daySessions ?? "").split(":");
		const count = d === today ? Number(n) + 1 : 1;
		meta.daySessions = `${today}:${count}`;
		if (count === 5) facts.add("day.sessions5");
	}
	if (facts.has("day.active")) {
		const yesterday = localDay(new Date(env.now.getFullYear(), env.now.getMonth(), env.now.getDate() - 1));
		const streak = env.meta.lastActiveDay === yesterday ? (env.meta.dayStreak ?? 1) + 1 : 1;
		meta.dayStreak = String(streak);
		if (STREAKS.includes(streak)) facts.add(`streak.day${streak}`);
	}
}
