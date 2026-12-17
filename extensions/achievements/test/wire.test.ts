import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { NOTE_ASK, NOTE_TYPE, toolSignal, turnSignal, wire, type Presenter } from "../core/wire.ts";
import type { Achievement, Rule, Signal } from "../core/types.ts";

const entry = (id: string, rule: Rule, roast = false): Achievement => ({
	id, title: id, category: roast ? "roasts" : "first-steps", rarity: "common", visibility: "visible",
	description: id, flavor: id, rule, ...(roast ? { roast: true as const } : {}),
});
const CATALOG = [
	entry("p", { fact: "prompt", scope: "life", gte: 1 }),
	entry("b", { fact: "bash.ok", scope: "life", gte: 1 }),
	entry("q", { fact: "session.quickie", scope: "life", gte: 1 }),
	entry("r", { fact: "roast.caps", scope: "life", gte: 1 }, true),
];

type Handler = (event: object, ctx: object) => unknown;

function harness(dir: string, opts: { mode?: string; settings?: object; sessionId?: string; catalog?: Achievement[] } = {}) {
	const handlers = new Map<string, Handler[]>();
	const log: string[] = [];
	const present: Presenter = {
		celebrate: (a, live) => void log.push(`celebrate:${a.id}:${live}`),
		settled: (list) => void log.push(`settled:${list.map((a) => a.id).join(",")}`),
		status: (t) => void log.push(`status:${t}`),
		warn: (t) => void log.push(`warn:${t}`),
		stop: () => void log.push("stop"),
	};
	const pi = {
		on: (e: string, h: Handler) => void handlers.set(e, [...(handlers.get(e) ?? []), h]),
		getSettings: () => opts.settings ?? {},
	};
	const sessionId = opts.sessionId ?? randomUUID();
	const ctx = { mode: opts.mode ?? "tui", sessionManager: { getSessionId: () => sessionId }, getContextUsage: () => ({ tokens: 10, contextWindow: 100, percent: 10 }) };
	const w = wire(pi as never, { stateDir: () => dir, clock: () => new Date(2026, 11, 16, 12), present, catalog: opts.catalog ?? CATALOG });
	// returns the last handler result, which is what a boundary event proposes
	const fire = (event: string, payload: object = {}): unknown => {
		let out: unknown;
		for (const h of handlers.get(event) ?? []) out = h({ type: event, ...payload }, ctx);
		return out;
	};
	const bash = (id: string, command: string, isError = false, text = "") => {
		fire("tool_execution_start", { toolCallId: id, toolName: "bash", args: { command } });
		fire("tool_execution_end", { toolCallId: id, toolName: "bash", isError, result: { content: [{ type: "text", text }] } });
	};
	const turnEnd = (text = "done", entries: object[] = []) =>
		fire("turn_end", { toolResults: [], entries, message: assistant([{ type: "text", text }]) }) as Boundary | undefined;
	return { fire, bash, turnEnd, log, view: w.view, signal: w.signal };
}

type Boundary = { entries: { type: string; customType?: string; content?: string; display?: boolean }[]; continue?: boolean };
const assistant = (content: object[], stopReason = "stop") => ({
	role: "assistant", content, stopReason,
	usage: { input: 1200, output: 300, cacheRead: 900, cacheWrite: 0, totalTokens: 2400, cost: { total: 0.0042 } },
});
const notes = (b: Boundary | undefined) => (b?.entries ?? []).filter((e) => e.customType === NOTE_TYPE);

const tmp = () => mkdtempSync(join(tmpdir(), "ach-wire-"));
const input = (text: string) => ({ text, source: "interactive" });

test("print mode records nothing and creates no db", () => {
	const dir = join(tmp(), "state");
	const h = harness(dir, { mode: "print" });
	h.fire("session_start", { reason: "startup" });
	h.fire("input", input("hello"));
	h.bash("c1", "ls");
	assert.equal(existsSync(dir), false);
	assert.deepEqual(h.log, []);
});

test("view is off outside tracking, live inside it, and off again after shutdown", () => {
	const off = harness(tmp(), { mode: "print" });
	off.fire("session_start", { reason: "startup" });
	assert.equal(off.view(), undefined);
	const s = { fact: "prompt", scope: "session" as const, gte: 3 };
	const h = harness(tmp(), { catalog: [...CATALOG, entry("s", s)], settings: { achievements: { roasts: false } } });
	h.fire("session_start", { reason: "startup" });
	h.fire("input", input("hello"));
	const v = h.view()!;
	assert.deepEqual([...v.unlocked.keys()], ["p"]);
	assert.equal(v.roasts, false);
	assert.deepEqual(v.progress(entry("s", s)), { have: 1, need: 3 });
	h.fire("session_shutdown", { reason: "quit" });
	assert.equal(h.view(), undefined);
});

test("disabled in settings records nothing", () => {
	const dir = join(tmp(), "state");
	const h = harness(dir, { settings: { achievements: { enabled: false } } });
	h.fire("session_start", { reason: "startup" });
	h.fire("input", input("hello"));
	assert.equal(existsSync(dir), false);
});

test("tui: prompt and bash unlock live, pill counts core", () => {
	const h = harness(tmp());
	h.fire("session_start", { reason: "startup" });
	assert.deepEqual(h.log, ["status:🏆 0/3"]);
	h.fire("input", input("hello"));
	assert.deepEqual(h.log.slice(1), ["celebrate:p:true", "status:🏆 1/3"]);
	h.fire("input", { text: "!ls", source: "interactive" });
	h.fire("input", { text: "hi", source: "extension" });
	h.bash("c1", "ls");
	assert.deepEqual(h.log.slice(3), ["celebrate:b:true", "status:🏆 2/3"]);
	h.fire("agent_settled", { aborted: false });
	assert.deepEqual(h.log.slice(5), ["settled:p,b", "status:🏆 2/3"]);
	h.fire("agent_settled", { aborted: false });
	assert.equal(h.log.at(-2), "settled:");
});

test("a nested tool call is ignored", () => {
	const h = harness(tmp());
	h.fire("session_start", { reason: "startup" });
	h.fire("tool_execution_start", { toolCallId: "n1", toolName: "bash", args: { command: "ls" }, parentToolCallId: "x" });
	h.fire("tool_execution_end", { toolCallId: "n1", toolName: "bash", isError: false, result: {}, parentToolCallId: "x" });
	assert.deepEqual(h.log, ["status:🏆 0/3"]);
});

test("a quit shutdown unlocks the quickie, celebrated once at the next start", () => {
	const dir = tmp();
	const h = harness(dir);
	h.fire("session_start", { reason: "startup" });
	h.turnEnd();
	h.fire("session_shutdown", { reason: "quit" });
	assert.ok(!h.log.some((l) => l.startsWith("celebrate:q")));
	assert.equal(h.log.at(-1), "stop");

	const next = harness(dir);
	next.fire("session_start", { reason: "startup" });
	assert.deepEqual(next.log, ["celebrate:q:false", "status:🏆 1/3"]);
	const third = harness(dir);
	third.fire("session_start", { reason: "startup" });
	assert.deepEqual(third.log, ["status:🏆 1/3"]);
});

test("a reload shutdown unlocks nothing and still stops", () => {
	const dir = tmp();
	const h = harness(dir);
	h.fire("session_start", { reason: "startup" });
	h.turnEnd();
	h.fire("session_shutdown", { reason: "reload" });
	assert.equal(h.log.at(-1), "stop");
	const next = harness(dir);
	next.fire("session_start", { reason: "reload" });
	assert.deepEqual(next.log, ["status:🏆 0/3"]);
});

test("session counters survive a reload of the same session", () => {
	const dir = tmp();
	const sessionId = randomUUID();
	const shout = input("WHY IS THIS STILL BROKEN AGAIN");
	const h = harness(dir, { sessionId });
	h.fire("session_start", { reason: "startup" });
	h.fire("input", shout);
	h.fire("input", shout);
	h.fire("session_shutdown", { reason: "reload" });
	const after = harness(dir, { sessionId });
	after.fire("session_start", { reason: "reload" });
	after.fire("input", shout);
	assert.ok(after.log.includes("celebrate:r:true"));
});

test("a shutdown that throws on a held write lock still stops and closes", () => {
	const dir = tmp();
	const h = harness(dir);
	h.fire("session_start", { reason: "startup" });
	const other = new DatabaseSync(join(dir, "state.sqlite"));
	other.exec("BEGIN IMMEDIATE");
	assert.throws(() => h.fire("session_shutdown", { reason: "quit" }), /locked/);
	other.exec("ROLLBACK");
	other.close();
	assert.equal(h.log.at(-1), "stop");
	h.fire("input", input("hello"));
	assert.equal(h.log.at(-1), "stop");
});

test("an unlock outside a run settles at once and stays out of the next run", () => {
	const h = harness(tmp(), { catalog: [...CATALOG, entry("c", { fact: "compact", scope: "life", gte: 1 })] });
	h.fire("session_start", { reason: "startup" });
	h.fire("session_compact", {});
	assert.deepEqual(h.log.slice(1, 3), ["celebrate:c:true", "settled:c"]);
	h.fire("input", input("hello"));
	h.fire("agent_settled", { aborted: false });
	assert.ok(h.log.includes("settled:p"), h.log.join(" | "));
});

test("a fork start records the fork fact", () => {
	const dir = tmp();
	harness(dir).fire("session_start", { reason: "fork" });
	const db = new DatabaseSync(join(dir, "state.sqlite"));
	assert.equal(db.prepare("SELECT value FROM counters WHERE key = 'fork'").get()?.value, 1);
	db.close();
});

test("a quit forgets the session, so a resumed one-turn session cannot quickie twice", () => {
	const dir = tmp();
	const sessionId = randomUUID();
	const h = harness(dir, { sessionId });
	h.fire("session_start", { reason: "startup" });
	h.turnEnd();
	h.fire("session_shutdown", { reason: "quit" });
	const back = harness(dir, { sessionId });
	back.fire("session_start", { reason: "resume" });
	back.fire("session_shutdown", { reason: "quit" });
	const db = new DatabaseSync(join(dir, "state.sqlite"));
	assert.equal(db.prepare("SELECT value FROM counters WHERE key = 'session.quickie'").get()?.value, 1);
	db.close();
});

test("roasts: false keeps roasts locked", () => {
	const h = harness(tmp(), { settings: { achievements: { roasts: false } } });
	h.fire("session_start", { reason: "startup" });
	for (let i = 0; i < 3; i++) h.fire("input", input("WHY IS THIS STILL BROKEN AGAIN"));
	assert.ok(!h.log.includes("celebrate:r:true"));
});

test("an unusable state dir warns once and later handlers do not throw", () => {
	const file = join(tmp(), "blocker");
	writeFileSync(file, "");
	const h = harness(join(file, "state"));
	h.fire("session_start", { reason: "startup" });
	h.fire("input", input("hello"));
	h.bash("c1", "ls");
	h.turnEnd();
	h.fire("agent_settled", { aborted: false });
	h.fire("session_shutdown", { reason: "quit" });
	assert.equal(h.log.filter((l) => l.startsWith("warn:")).length, 1);
	assert.deepEqual(h.log.filter((l) => !l.startsWith("warn:")), ["stop"]);
});

test("privacy: no prompt or command text reaches the db", () => {
	const dir = tmp();
	const h = harness(dir);
	h.fire("session_start", { reason: "startup" });
	h.fire("input", input("SECRETWORD please"));
	h.bash("c1", "echo SECRETWORD", false, "SECRETWORD");
	h.fire("tool_execution_start", { toolCallId: "c2", toolName: "edit", args: { path: "/SECRETWORD.ts" } });
	h.fire("tool_execution_end", { toolCallId: "c2", toolName: "edit", isError: false, result: {} });
	h.fire("session_shutdown", { reason: "quit" });
	for (const f of ["state.sqlite", "state.sqlite-wal"]) {
		const p = join(dir, f);
		if (existsSync(p)) assert.equal(readFileSync(p).includes("SECRETWORD"), false, f);
	}
	assert.ok(existsSync(join(dir, "state.sqlite")));
});

const toolRungs = (n: number) => Array.from({ length: n }, (_, i) => entry(`t${i + 1}`, { fact: "tool", scope: "life", gte: i + 1 }));

test("note: three tool unlocks in one turn ride one turn_end, and settle sends nothing more", () => {
	const h = harness(tmp(), { catalog: toolRungs(3) });
	h.fire("session_start", { reason: "startup" });
	for (const id of ["c1", "c2", "c3"]) h.bash(id, "ls");
	const b = h.turnEnd();
	assert.equal(notes(b).length, 1);
	const [n] = notes(b);
	assert.equal(n.display, false);
	assert.equal(b?.continue, undefined, "a note never asks for another provider request");
	for (const id of ["t1", "t2", "t3"]) assert.match(n.content ?? "", new RegExp(`^\\[achievements\\] "${id}" \\(common\\): `, "m"));
	assert.ok(n.content?.endsWith(`\n${NOTE_ASK}`));
	assert.equal(h.fire("agent_before_settle", { entries: [] }), undefined);
	assert.equal(h.turnEnd(), undefined, "flushed unlocks are never carried");
});

test("note: eight unlocks give five lines, legendary first, roasts before commons, and the rest as a count", () => {
	const catalog = [...toolRungs(6), entry("r7", { fact: "tool", scope: "life", gte: 7 }, true), { ...entry("t8", { fact: "tool", scope: "life", gte: 8 }), rarity: "legendary" as const }];
	const h = harness(tmp(), { catalog });
	h.fire("session_start", { reason: "startup" });
	for (let i = 0; i < 8; i++) h.bash(`c${i}`, "ls");
	const lines = (notes(h.turnEnd())[0].content ?? "").split("\n");
	assert.deepEqual(lines.slice(0, 5).map((l) => l.match(/"(\w+)"/)?.[1]), ["t8", "r7", "t1", "t2", "t3"]);
	assert.match(lines[1], /^\[achievements\] "r7" \(roast\): /);
	assert.equal(lines[5], "[achievements] ...and 3 more.");
	assert.equal(lines.length, 7);
});

test("note: an idle unlock waits for the next turn_end, and the note keeps earlier proposals first", () => {
	const h = harness(tmp());
	h.fire("session_start", { reason: "startup" });
	h.fire("input", input("hello"));
	const prior = { type: "custom", customType: "someone-else" };
	const b = h.turnEnd("ok", [prior]);
	assert.deepEqual(b?.entries[0], prior);
	assert.equal(b?.entries.length, 2);
	assert.match(notes(b)[0].content ?? "", /^\[achievements\] "p" \(common\): /m);
});

test("note: the last turn's unlock goes out at agent_before_settle", () => {
	const h = harness(tmp());
	h.fire("session_start", { reason: "startup" });
	h.turnEnd();
	h.fire("input", { text: "hi", source: "interactive", streamingBehavior: "followUp" });
	const b = h.fire("agent_before_settle", { entries: [] }) as Boundary;
	assert.match(notes(b)[0].content ?? "", /^\[achievements\] "p" \(common\): /m);
});

test("note: an aborted run's unlock waits for the next run's first turn_end", () => {
	const h = harness(tmp(), { catalog: [entry("ab", { fact: "abort", scope: "life", gte: 1 })] });
	h.fire("session_start", { reason: "startup" });
	h.fire("agent_settled", { aborted: true });
	assert.ok(h.log.includes("settled:ab"));
	assert.match(notes(h.turnEnd())[0].content ?? "", /^\[achievements\] "ab" \(common\): /m);
});

test("note: a held write lock on the note tick still delivers the note", () => {
	const dir = tmp();
	const h = harness(dir);
	h.fire("session_start", { reason: "startup" });
	h.fire("input", input("hello"));
	const other = new DatabaseSync(join(dir, "state.sqlite"));
	other.exec("BEGIN IMMEDIATE");
	try {
		const b = h.fire("agent_before_settle", { entries: [] }) as Boundary;
		assert.match(notes(b)[0].content ?? "", /^\[achievements\] "p" \(common\): /m);
	} finally {
		other.exec("ROLLBACK");
		other.close();
	}
});

test("an amount fact crosses its threshold on the turn that carries the amount", () => {
	const h = harness(tmp(), { catalog: [entry("tok", { fact: "tokens.out", scope: "life", gte: 500 })] });
	h.fire("session_start", { reason: "startup" });
	assert.equal(h.turnEnd(), undefined, "300 output tokens are short of 500");
	assert.match(notes(h.turnEnd())[0].content ?? "", /^\[achievements\] "tok" /m);
});

test("compact reason, model id, thinking level and mcp each reach their fact", () => {
	const facts = ["compact.manual", "model.back", "think.max", "mcp.change"];
	const h = harness(tmp(), { catalog: facts.map((f) => entry(f, { fact: f, scope: "life", gte: 1 })) });
	h.fire("session_start", { reason: "startup" });
	h.fire("session_compact", { reason: "manual" });
	for (const id of ["a", "b", "a"]) h.fire("model_select", { model: { provider: "p", id } });
	h.fire("thinking_level_select", { level: "xhigh", previousLevel: "low" });
	h.fire("mcp_servers_change", {});
	assert.deepEqual(h.log.filter((l) => l.startsWith("celebrate:")), facts.map((f) => `celebrate:${f}:true`));
});

test("note.sent: the inner note unlock rides the next flush, and nothing is told twice", () => {
	const h = harness(tmp(), { catalog: [CATALOG[0], entry("ns", { fact: "note.sent", scope: "life", gte: 1 })] });
	h.fire("session_start", { reason: "startup" });
	h.fire("input", input("hello"));
	const first = notes(h.turnEnd())[0].content ?? "";
	assert.match(first, /^\[achievements\] "p" /m);
	assert.doesNotMatch(first, /"ns"/);
	const second = notes(h.fire("agent_before_settle", { entries: [] }) as Boundary)[0].content ?? "";
	assert.match(second, /^\[achievements\] "ns" /m);
	assert.doesNotMatch(second, /"p"/);
	assert.equal(h.turnEnd(), undefined);
});

test("user_bash reaches the engine as ubash: its card settles at once and the agent hears of it next turn", () => {
	const h = harness(tmp(), { catalog: [...CATALOG, entry("u", { fact: "ubash", scope: "life", gte: 1 })] });
	h.fire("session_start", { reason: "startup" });
	assert.equal(h.fire("user_bash", { command: "git push", excludeFromContext: false, cwd: "/" }), undefined);
	assert.deepEqual(h.log.slice(1, 3), ["celebrate:u:true", "settled:u"]);
	assert.match(notes(h.turnEnd())[0].content ?? "", /^\[achievements\] "u" \(common\): /m);
});

test("tellAgent: false never adds a note", () => {
	const h = harness(tmp(), { settings: { achievements: { tellAgent: false } } });
	h.fire("session_start", { reason: "startup" });
	h.fire("input", input("hello"));
	assert.ok(h.log.includes("celebrate:p:true"));
	assert.equal(h.turnEnd(), undefined);
	assert.equal(h.fire("agent_before_settle", { entries: [] }), undefined);
});

test("a shutdown unlock replayed at the next start is celebrated and never told", () => {
	const dir = tmp();
	const h = harness(dir);
	h.fire("session_start", { reason: "startup" });
	h.turnEnd();
	h.fire("session_shutdown", { reason: "quit" });
	const next = harness(dir);
	next.fire("session_start", { reason: "startup" });
	assert.ok(next.log.includes("celebrate:q:false"));
	assert.equal(next.turnEnd(), undefined);
});

test("turnSignal reads text, thinking length, stop, usage and context from the assistant message", () => {
	const message = assistant([
		{ type: "thinking", thinking: "abcd" }, { type: "text", text: "one" },
		{ type: "toolCall", id: "x", name: "bash", arguments: {} }, { type: "text", text: "two" }, { type: "thinking", thinking: "ef" },
	], "toolUse");
	assert.deepEqual(turnSignal({ message, toolResults: [{}, {}] } as never, { getContextUsage: () => ({ tokens: 1, contextWindow: 2, percent: 42 }) }), {
		kind: "turn", tools: 2, contextPct: 42, text: "one\ntwo", thinking: 6, stop: "toolUse",
		usage: { input: 1200, output: 300, cacheRead: 900, cost: 0.0042 },
	});
	const unknown = turnSignal({ message, toolResults: [] } as never, { getContextUsage: () => ({ tokens: null, contextWindow: 2, percent: null }) });
	assert.equal("contextPct" in unknown && unknown.contextPct, undefined);
});

test("toolSignal reads added text, edit count, paging, background and reviewer from the args", () => {
	const sig = (name: string, args: Record<string, unknown>) => {
		const s = toolSignal(name, args, { isError: false, durationMs: 5, result: { content: [] } } as never);
		assert.equal(s.kind, "tool");
		return s as Extract<Signal, { kind: "tool" }>;
	};
	const edit = sig("edit", { path: "a.ts", edits: [{ oldText: "x", newText: "a" }, { oldText: "y", newText: "b" }] });
	assert.deepEqual([edit.added, edit.edits, edit.paged], ["a\nb", 2, false]);
	assert.deepEqual(sig("write", { path: "b.ts", content: "x\ny" }), {
		kind: "tool", name: "write", ok: true, ms: 5, command: undefined, path: "b.ts", output: undefined,
		added: "x\ny", edits: undefined, paged: false, background: undefined, reviewer: undefined,
	});
	assert.equal(sig("read", { path: "c", offset: 10 }).paged, true);
	assert.equal(sig("read", { path: "c" }).paged, false);
	const bg = sig("Agent", { prompt: "p", subagent_type: "code-reviewer", run_in_background: true });
	assert.deepEqual([bg.background, bg.reviewer], [true, true]);
	const fg = sig("Agent", { prompt: "p", subagent_type: "Explore" });
	assert.deepEqual([fg.background, fg.reviewer], [false, false]);
});

test("privacy: assistant text, added text and a ! command never reach the db", () => {
	const dir = tmp();
	const h = harness(dir);
	h.fire("session_start", { reason: "startup" });
	h.turnEnd("SECRETWORD in the reply");
	h.fire("tool_execution_start", { toolCallId: "e1", toolName: "edit", args: { path: "/x.ts", edits: [{ oldText: "a", newText: "SECRETWORD" }] } });
	h.fire("tool_execution_end", { toolCallId: "e1", toolName: "edit", isError: false, result: {} });
	h.fire("tool_execution_start", { toolCallId: "w1", toolName: "write", args: { path: "/y.ts", content: "SECRETWORD" } });
	h.fire("tool_execution_end", { toolCallId: "w1", toolName: "write", isError: false, result: {} });
	h.fire("user_bash", { command: "echo SECRETWORD", excludeFromContext: false, cwd: "/" });
	h.fire("session_shutdown", { reason: "quit" });
	for (const f of ["state.sqlite", "state.sqlite-wal"]) {
		const p = join(dir, f);
		if (existsSync(p)) assert.equal(readFileSync(p).includes("SECRETWORD"), false, f);
	}
});
