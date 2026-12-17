import { derive, newSession, type Env } from "../../core/facts.ts";
import type { Signal } from "../../core/types.ts";

export interface Scenario {
	name: string;
	run(): string[];
	expect: string[];
	absent?: string[];
}

const NOON = new Date(2026, 11, 16, 12); // a Wednesday
const MIN = 60_000;
const HOUR = 60 * MIN;
const at = (ms: number) => new Date(NOON.getTime() + ms);
type Step = Signal | [Signal, Date];

// drives derive like the engine does and returns what the last step emitted, amounts included
export function play(steps: Step[], meta: Env["meta"] = { lastActiveDay: "2026-12-16" }): string[] {
	const s = newSession();
	const m: Env["meta"] = { ...meta };
	let last: string[] = [];
	for (const step of steps) {
		const [sig, now] = Array.isArray(step) ? step : [step, NOON];
		const r = derive(sig, s, { now, meta: m });
		for (const f of r.facts) s.counts.set(f, (s.counts.get(f) ?? 0) + 1);
		for (const [k, n] of Object.entries(r.amounts)) s.counts.set(k, (s.counts.get(k) ?? 0) + n);
		for (const [k, v] of Object.entries(r.meta)) {
			if (k === "firstPromptAt" || k === "lastPromptAt" || k === "dayStreak") m[k] = Number(v);
			else if (k === "lastActiveDay" || k === "daySessions") m[k] = v;
		}
		last = [...r.facts, ...Object.keys(r.amounts)];
	}
	return last;
}

const P = (text = "x", extra: Partial<Extract<Signal, { kind: "prompt" }>> = {}): Signal => ({ kind: "prompt", text, images: 0, ...extra });
const T = (name: string, ok = true, extra: Partial<Extract<Signal, { kind: "tool" }>> = {}): Signal => ({ kind: "tool", name, ok, ...extra });
const B = (command: string, ok = true, output = ""): Signal => T("bash", ok, { command, output });
const TURN = (extra: Partial<Extract<Signal, { kind: "turn" }>> = {}): Signal => ({ kind: "turn", tools: 0, text: "", thinking: 0, stop: "stop", ...extra });
const SETTLED = (aborted = false): Signal => ({ kind: "settled", aborted });
const rep = <T>(n: number, x: T): T[] => Array(n).fill(x);
const turns = (n: number) => rep(n, TURN());
const usage = (u: Partial<{ input: number; output: number; cacheRead: number; cost: number }>) => TURN({ usage: { input: 0, output: 0, cacheRead: 0, cost: 0, ...u } });
const day = (d: number, h = 12) => new Date(2026, 11, d, h); // the 19th is a Saturday

// a pair: `steps` ends on the boundary and emits `fact`; `near` stops one short and does not
function pair(fact: string, steps: () => Step[], near: () => Step[]): Scenario[] {
	return [
		{ name: `${fact} at its boundary`, run: () => play(steps()), expect: [fact] },
		{ name: `${fact} one short`, run: () => play(near()), expect: [], absent: [fact] },
	];
}

export const SEQUENCES: Scenario[] = [
	...pair("prompt.steer", () => [P("x", { streaming: "steer" })], () => [P("x")]),
	...pair("prompt.dup", () => [P("same"), P(" same ")], () => [P("same"), P("other")]),
	...pair("prompt.rapid", () => [[P("a"), at(0)], [P("b"), at(30_000)], [P("c"), at(MIN)]], () => [[P("a"), at(0)], [P("b"), at(30_000)], [P("c"), at(MIN + 1)]]),
	...pair("prompt.idle", () => [[P("a"), at(0)], [P("b"), at(HOUR)]], () => [[P("a"), at(0)], [P("b"), at(HOUR - 1)]]),
	...pair("prompt.overnight", () => [[P("a"), at(0)], [P("b"), at(8 * HOUR)]], () => [[P("a"), at(0)], [P("b"), at(8 * HOUR - 1)]]),
	{ name: "day.sessions5 on the fifth session of a day", run: () => play([P()], { lastActiveDay: "2026-12-16", daySessions: "2026-12-16:4" }), expect: ["day.sessions5"] },
	{ name: "day.sessions5 one short", run: () => play([P()], { lastActiveDay: "2026-12-16", daySessions: "2026-12-16:3" }), expect: [], absent: ["day.sessions5"] },
	{ name: "day.sessions5 counts restart on a new day", run: () => play([P()], { lastActiveDay: "2026-12-16", daySessions: "2026-12-15:4" }), expect: [], absent: ["day.sessions5"] },
	...[3, 7, 30, 100].flatMap((n): Scenario[] => [
		{ name: `streak.day${n} grows from yesterday`, run: () => play([P()], { lastActiveDay: "2026-12-15", dayStreak: n - 1 }), expect: [`streak.day${n}`] },
		{ name: `streak.day${n} one short`, run: () => play([P()], { lastActiveDay: "2026-12-15", dayStreak: n - 2 }), expect: [], absent: [`streak.day${n}`] },
	]),
	{ name: "a gap day restarts the streak", run: () => play([P()], { lastActiveDay: "2026-12-14", dayStreak: 2 }), expect: [], absent: ["streak.day3"] },
	{ name: "the streak only moves on the first prompt of a day", run: () => play([P()], { lastActiveDay: "2026-12-16", dayStreak: 2 }), expect: [], absent: ["streak.day3"] },

	...pair("web.search", () => [T("web_search")], () => [T("web_search", false)]),
	...pair("web.fetch", () => [T("web_fetch")], () => [T("web_fetch", false)]),
	...pair("web.browser", () => [T("agent_browser_click")], () => [T("browser")]),
	...pair("delegate.bg", () => [T("Agent", true, { background: true })], () => [T("Agent", true, { background: false })]),
	...pair("delegate.wide", () => rep(3, T("Agent")), () => [T("Agent"), T("Agent"), TURN(), T("Agent")]),
	...pair("delegate.review", () => [T("Agent", true, { reviewer: true })], () => [T("Agent", true, { reviewer: false })]),
	...pair("tool.todo", () => [T("todo_write")], () => [T("task")]),
	...pair("tool.ext", () => [T("custom_thing")], () => [T("read")]),
	...pair("tool.mcp", () => [T("mcp__srv__x")], () => [T("grep")]),
	...pair("tool.slow", () => [T("read", true, { ms: MIN })], () => [T("read", true, { ms: MIN - 1 })]),
	...pair("tool.epic", () => [T("read", true, { ms: 30 * MIN })], () => [T("read", true, { ms: 30 * MIN - 1 })]),
	...pair("bash.fail", () => [B("ls", false)], () => [B("ls")]),
	...pair("err.3", () => rep(3, T("read", false)), () => rep(2, T("read", false))),
	...pair("err.recover", () => [...rep(5, T("read", false)), T("read")], () => [...rep(4, T("read", false)), T("read")]),
	...pair("read.paged", () => [T("read", true, { paged: true })], () => [T("read", true, { paged: false })]),
	...pair("read.again", () => rep(5, T("read", true, { path: "a" })), () => [...rep(4, T("read", true, { path: "a" })), T("read", true, { path: "b" })]),
	...pair("read.streak", () => rep(10, T("read")), () => [...rep(9, T("read")), B("ls"), T("read")]),
	...pair("edit.multi", () => [T("edit", true, { edits: 5 })], () => [T("edit", true, { edits: 4 })]),
	...pair("edit.mega", () => [T("edit", true, { edits: 20 })], () => [T("edit", true, { edits: 19 })]),
	...pair("edit.fail", () => [T("edit", false)], () => [T("edit")]),
	...pair("edit.fail3", () => rep(3, T("edit", false)), () => [T("edit", false), T("edit", false), T("edit"), T("edit", false)]),
	...pair("write.new", () => [T("write", true, { added: "x" })], () => [T("write", false, { added: "x" })]),
	...pair("write.big", () => [T("write", true, { added: rep(300, "x").join("\n") })], () => [T("write", true, { added: rep(299, "x").join("\n") })]),
	...pair("write.tiny", () => [T("write", true, { added: " x \n" })], () => [T("write", true, { added: "a\nb" })]),
	...pair("write.over", () => rep(3, T("write", true, { path: "a", added: "x" })), () => [...rep(2, T("write", true, { path: "a", added: "x" })), T("write", true, { path: "b", added: "x" })]),
	...pair("write.lines", () => [T("write", true, { added: "a\nb" })], () => [T("edit", true, { added: "a\nb" })]),
	...pair("work.unattended", () => [[P(), at(0)], [T("read"), at(30 * MIN)]], () => [[P(), at(0)], [T("read"), at(30 * MIN - 1)]]),
	{ name: "work.unattended once per run", run: () => play([[P(), at(0)], [T("read"), at(30 * MIN)], [T("read"), at(31 * MIN)]]), expect: [], absent: ["work.unattended"] },

	...pair("commit.night", () => [[B("git commit -m 'feat: x'"), day(16, 3)]], () => [[B("git commit -m 'feat: x'"), day(16, 5)]]),
	...pair("commit.weekend", () => [[B("git commit -m 'feat: x'"), day(19)]], () => [[B("git commit -m 'feat: x'"), day(18)]]),
	...pair("push.weekend", () => [[B("git push"), day(20)]], () => [[B("git push"), day(21)]]),
	...pair("lint.fail", () => [B("golangci-lint run", false)], () => [B("golangci-lint run")]),
	...pair("lint.recovered", () => [B("golangci-lint run", false), B("golangci-lint run")], () => [B("golangci-lint run"), B("golangci-lint run")]),
	...pair("type.pass", () => [B("tsc --noEmit")], () => [B("tsc --noEmit", false)]),
	...pair("type.fail", () => [B("mypy src", false)], () => [B("mypy src")]),
	...pair("test.flaky", () => [B("go test ./...", false), B("go test ./...")], () => [B("go test ./...", false), T("edit"), B("go test ./...")]),
	...pair("test.rerun", () => rep(3, B("go test ./...")), () => [B("go test ./..."), B("go test ./..."), T("edit"), B("go test ./...")]),
	...pair("test.wall", () => rep(5, B("go test ./...", false)), () => [...rep(4, B("go test ./...", false)), B("go test ./..."), B("go test ./...", false)]),
	...pair("test.green10", () => rep(10, B("go test ./...")), () => [...rep(9, B("go test ./...")), B("go test ./...", false)]),
	...pair("verify.trio", () => [B("go test ./..."), B("golangci-lint run"), B("go build ./...")], () => [B("go test ./..."), B("golangci-lint run"), B("ls")]),
	{ name: "verify.trio once per session", run: () => play([B("go test ./..."), B("golangci-lint run"), B("go build ./..."), B("tsc")]), expect: [], absent: ["verify.trio"] },
	...pair("commit.green", () => [B("go test ./..."), B("git commit -m 'feat: x'")], () => [B("go test ./..."), T("edit"), B("git commit -m 'feat: x'")]),
	...pair("commit.red", () => [B("go test ./...", false), B("git commit -m 'feat: x'")], () => [B("go test ./..."), B("git commit -m 'feat: x'")]),
	...pair("commit.untested", () => [...rep(3, T("edit")), B("git commit -m 'feat: x'")], () => [...rep(2, T("edit")), B("git commit -m 'feat: x'")]),
	...pair("push.red", () => [B("go test ./...", false), B("git push")], () => [B("go test ./..."), B("git push")]),
	{ name: "a sin fires on a failed agent call, the plain fact does not", run: () => play([B("rm -rf x", false)]), expect: ["rm.rf"], absent: ["cmd.rm", "bash.ok"] },
	{ name: "ubash earns command facts and shipping tags, never bash or test facts", run: () => play([{ kind: "ubash", command: "go test ./... && git commit -m wip" }]), expect: ["ubash", "commit.ok", "git.commit.lazy"], absent: ["bash.ok", "test.pass", "test.fail", "tool"] },
	{ name: "ubash push carries its clock variants", run: () => play([[{ kind: "ubash", command: "git push" }, day(18, 17)]]), expect: ["push.ok", "push.friday"] },

	...pair("think", () => [TURN({ thinking: 1 })], () => [TURN()]),
	...pair("think.big", () => [TURN({ thinking: 10_000 })], () => [TURN({ thinking: 9_999 })]),
	...pair("think.huge", () => [TURN({ thinking: 30_000 })], () => [TURN({ thinking: 29_999 })]),
	...pair("think.chars", () => [TURN({ thinking: 5 })], () => [TURN()]),
	...pair("stop.error", () => [TURN({ stop: "error" })], () => [TURN({ stop: "aborted" })]),
	...pair("tokens.out", () => [usage({ output: 1 })], () => [usage({})]),
	...pair("tokens.in", () => [usage({ input: 1 })], () => [usage({})]),
	...pair("tokens.cache", () => [usage({ cacheRead: 1 })], () => [usage({})]),
	...pair("cost.micro", () => [usage({ cost: 0.000001 })], () => [usage({ cost: 0.0000004 })]),
	...pair("turn.fat", () => [usage({ output: 8000 })], () => [usage({ output: 7999 })]),
	...pair("cache.cold", () => [...turns(3), usage({ input: 50_000 })], () => [...turns(2), usage({ input: 50_000 })]),
	...pair("ctx.half", () => [TURN({ contextPct: 50 })], () => [TURN({ contextPct: 49.9 })]),
	...pair("ctx.high", () => [TURN({ contextPct: 80 })], () => [TURN({ contextPct: 79 })]),
	...pair("ctx.brim", () => [TURN({ contextPct: 95 })], () => [TURN({ contextPct: 95 }), TURN({ contextPct: 99 })]),
	...pair("turn.huge", () => [TURN({ tools: 10 })], () => [TURN({ tools: 9 })]),
	...pair("turn.empty", () => [TURN()], () => [TURN({ stop: "toolUse" })]),
	...pair("agent.ack", () => [{ kind: "ui", what: "note" }, TURN({ text: "Nice trophy!" })], () => [TURN({ text: "Nice trophy!" })]),
	...pair("run.long", () => [P(), ...turns(25), SETTLED()], () => [P(), ...turns(24), SETTLED()]),
	...pair("run.epic", () => [P(), ...turns(100), SETTLED()], () => [P(), ...turns(99), SETTLED()]),
	...pair("run.saga", () => [P(), ...turns(250), SETTLED()], () => [P(), ...turns(249), SETTLED()]),
	...pair("run.30m", () => [[P(), at(0)], [SETTLED(), at(30 * MIN)]], () => [[P(), at(0)], [SETTLED(), at(30 * MIN - 1)]]),
	...pair("run.2h", () => [[P(), at(0)], [SETTLED(), at(2 * HOUR)]], () => [[P(), at(0)], [SETTLED(), at(2 * HOUR - 1)]]),
	...pair("run.8h", () => [[P(), at(0)], [SETTLED(), at(8 * HOUR)]], () => [[P(), at(0)], [SETTLED(), at(8 * HOUR - 1)]]),
	...pair("run.blink", () => [[P(), at(0)], [TURN(), at(1000)], [SETTLED(), at(2999)]], () => [[P(), at(0)], [TURN(), at(1000)], [SETTLED(), at(3000)]]),
	{ name: "run.blink needs a turn", run: () => play([[P(), at(0)], [SETTLED(), at(100)]]), expect: [], absent: ["run.blink"] },
	...pair("run.clean", () => [P(), ...turns(25), SETTLED()], () => [P(), T("read", false), ...turns(25), SETTLED()]),
	...pair("run.mute", () => [P(), ...turns(19), TURN({ text: "done" }), SETTLED()], () => [P(), TURN({ text: "hm" }), ...turns(18), TURN({ text: "done" }), SETTLED()]),
	{ name: "run facts wait for a prompt and fire once per run", run: () => play([P(), ...turns(25), SETTLED(), SETTLED()]), expect: [], absent: ["run.long"] },
	...pair("abort.fast", () => [[P(), at(0)], [SETTLED(true), at(5000)]], () => [[P(), at(0)], [SETTLED(true), at(5001)]]),
	...pair("abort.late", () => [P(), ...turns(30), SETTLED(true)], () => [P(), ...turns(29), SETTLED(true)]),
	...pair("oneshot", () => [P(), ...turns(30), { kind: "shutdown" }], () => [P(), P("again"), ...turns(30), { kind: "shutdown" }]),
	...pair("oneshot.epic", () => [P(), ...turns(150), { kind: "shutdown" }], () => [P(), ...turns(149), { kind: "shutdown" }]),
	...pair("session.empty", () => [{ kind: "shutdown" }], () => [P(), { kind: "shutdown" }]),
	...pair("session.long", () => [[P(), at(0)], [{ kind: "shutdown" }, at(4 * HOUR)]], () => [[P(), at(0)], [{ kind: "shutdown" }, at(4 * HOUR - 1)]]),
	...pair("session.day", () => [[P(), at(0)], [{ kind: "shutdown" }, at(24 * HOUR)]], () => [[P(), at(0)], [{ kind: "shutdown" }, at(24 * HOUR - 1)]]),

	...(["resume", "new", "reload"] as const).flatMap((r) => pair(`session.${r}`, () => [{ kind: "start", reason: r }], () => [{ kind: "start", reason: "startup" }])),
	...(["manual", "overflow"] as const).flatMap((r) => pair(`compact.${r}`, () => [{ kind: "compact", reason: r }], () => [{ kind: "compact", reason: "threshold" }])),
	...pair("compact.failed", () => [{ kind: "compact-failed" }], () => [{ kind: "compact", reason: "threshold" }]),
	...pair("think.switch", () => [{ kind: "thinking", level: "low" }], () => [{ kind: "model", id: "a/b" }]),
	...pair("think.max", () => [{ kind: "thinking", level: "xhigh" }], () => [{ kind: "thinking", level: "high" }]),
	...pair("think.off", () => [{ kind: "thinking", level: "off" }], () => [{ kind: "thinking", level: "low" }]),
	...pair("model.back", () => [{ kind: "model", id: "a" }, { kind: "model", id: "b" }, { kind: "model", id: "a" }], () => [{ kind: "model", id: "a" }, { kind: "model", id: "b" }, { kind: "model", id: "c" }]),
	...pair("mcp.change", () => [{ kind: "mcp" }], () => [{ kind: "tree" }]),
	...pair("browser.open", () => [{ kind: "ui", what: "browser" }], () => [{ kind: "ui", what: "tour" }]),
	...pair("browser.tour", () => [{ kind: "ui", what: "tour" }], () => [{ kind: "ui", what: "bottom" }]),
	...pair("browser.bottom", () => [{ kind: "ui", what: "bottom" }], () => [{ kind: "ui", what: "browser" }]),
	...pair("demo", () => [{ kind: "ui", what: "demo" }], () => [{ kind: "ui", what: "demo-all" }]),
	...pair("demo.all", () => [{ kind: "ui", what: "demo-all" }], () => [{ kind: "ui", what: "demo" }]),
	{ name: "write counts lines without the trailing newline", run: () => play([T("write", true, { added: rep(299, "x").join("\n") + "\n" })]), expect: [], absent: ["write.big"] },
	{ name: "write.tiny takes one line with its newline", run: () => play([T("write", true, { added: "x\n" })]), expect: ["write.tiny"] },
	{ name: "write.tiny skips two lines with a newline", run: () => play([T("write", true, { added: "a\nb\n" })]), expect: [], absent: ["write.tiny"] },
	{ name: "lint.recovered fires once per failure", run: () => play([B("golangci-lint run", false), B("golangci-lint run"), B("golangci-lint run")]), expect: [], absent: ["lint.recovered"] },
	{ name: "lint.recovered re-arms after the next failure", run: () => play([B("golangci-lint run", false), B("golangci-lint run"), B("golangci-lint run", false), B("golangci-lint run")]), expect: ["lint.recovered"] },
	{ name: "commit.red counts a rejected commit", run: () => play([B("go test ./...", false), B("git commit -m 'feat: x'", false)]), expect: ["commit.red"], absent: ["commit.ok"] },
	{ name: "push.red counts a rejected push", run: () => play([B("go test ./...", false), B("git push", false)]), expect: ["push.red"], absent: ["push.ok"] },
	{ name: "commit.untested counts a rejected commit", run: () => play([...rep(3, T("edit")), B("git commit -m 'feat: x'", false)]), expect: ["commit.untested"] },
	{ name: "commit.untested skips a commit after a test ran", run: () => play([...rep(3, T("edit")), B("go test ./..."), B("git commit -m 'feat: x'")]), expect: [], absent: ["commit.untested"] },
	{ name: "commit.green stays ok-only", run: () => play([B("go test ./..."), B("git commit -m 'feat: x'", false)]), expect: [], absent: ["commit.green", "commit.weekend"] },
	{ name: "commit.night holds at 4", run: () => play([[B("git commit -m 'feat: x'"), day(16, 4)]]), expect: ["commit.night"] },
	{ name: "commit.weekend on Sunday", run: () => play([[B("git commit -m 'feat: x'"), day(20)]]), expect: ["commit.weekend"] },
	{ name: "push.weekend on Saturday", run: () => play([[B("git push"), day(19)]]), expect: ["push.weekend"] },
	{ name: "cache.cold needs 50k input", run: () => play([...turns(3), usage({ input: 49_999 })]), expect: [], absent: ["cache.cold"] },
	{ name: "cache.cold skips a cache hit", run: () => play([...turns(3), usage({ input: 50_000, cacheRead: 1 })]), expect: [], absent: ["cache.cold"] },
	{ name: "turn.empty skips a turn with a tool", run: () => play([TURN({ tools: 1 })]), expect: [], absent: ["turn.empty"] },
	{ name: "turn.empty skips a turn with text", run: () => play([TURN({ text: "x" })]), expect: [], absent: ["turn.empty"] },
	{ name: "ubash test flags count, outcomes never", run: () => play([{ kind: "ubash", command: "go test -race -v ./..." }]), expect: ["ubash", "test.race", "test.verbose"], absent: ["test.pass", "test.fail"] },
	...pair("note.sent", () => [{ kind: "ui", what: "note" }], () => [{ kind: "ui", what: "demo" }]),
];
