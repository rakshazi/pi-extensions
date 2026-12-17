import { after, test } from "node:test";
import assert from "node:assert/strict";
import { derive, newSession, type Env, type SessionState } from "../core/facts.ts";
import type { Signal } from "../core/types.ts";
import { LEGACY_FACTS } from "./cases/legacy.ts";

const seen = new Set<string>();
const WED_NOON = new Date(2026, 11, 16, 12, 0); // a Wednesday

function step(s: SessionState, sig: Signal, env: Partial<Env> = {}): string[] {
	const { facts } = derive(sig, s, { now: env.now ?? WED_NOON, meta: env.meta ?? { lastActiveDay: "2026-12-16" } });
	for (const f of facts) s.counts.set(f, (s.counts.get(f) ?? 0) + 1);
	const legacy = facts.filter((f) => LEGACY_FACTS.includes(f));
	for (const f of legacy) seen.add(f);
	return legacy;
}

const prompt = (text: string, images = 0): Signal => ({ kind: "prompt", text, images });
const tool = (name: string, ok = true, extra: Partial<Extract<Signal, { kind: "tool" }>> = {}): Signal => ({ kind: "tool", name, ok, ...extra });
const sh = (command: string, ok = true, output = ""): Signal => tool("bash", ok, { command, output });

test("prompt facts", () => {
	const s = newSession();
	const f = step(s, prompt("fuck, please help?"), { meta: {} });
	for (const k of ["prompt", "session.active", "day.active", "prompt.polite", "prompt.question", "prompt.swear"]) assert.ok(f.includes(k), k);
	assert.ok(!f.includes("prompt.short"));
	assert.ok(!step(s, prompt("again")).includes("session.active"));
	assert.ok(step(s, prompt("hi"), { now: new Date(2026, 11, 16, 3) }).includes("prompt.night"));
	assert.ok(step(s, prompt("hi"), { now: new Date(2026, 11, 16, 6) }).includes("prompt.dawn"));
	assert.ok(!step(s, prompt("hi"), { now: new Date(2026, 11, 16, 7) }).includes("prompt.dawn"));
	assert.ok(step(s, prompt("hi"), { now: new Date(2026, 11, 19, 12) }).includes("prompt.weekend"));
	assert.ok(step(s, prompt("look", 1)).includes("prompt.image"));
	assert.ok(step(s, prompt("word ".repeat(1000))).includes("prompt.essay"));
	assert.ok(step(s, prompt("ok go")).includes("prompt.short"));
	assert.ok(!step(s, prompt("ok go now")).includes("prompt.short"));
	assert.ok(!step(s, prompt("word ".repeat(999))).includes("prompt.essay"));
	assert.ok(!step(s, prompt("hi")).includes("day.active"));
	const at4 = step(s, prompt("hi"), { now: new Date(2026, 11, 16, 4, 59) });
	assert.ok(at4.includes("prompt.night") && !at4.includes("prompt.dawn"));
	const at5 = step(s, prompt("hi"), { now: new Date(2026, 11, 16, 5) });
	assert.ok(at5.includes("prompt.dawn") && !at5.includes("prompt.night"));
	assert.deepEqual(step(s, prompt("/model x?")).sort(), ["prompt"]);
});

test("prompt meta: first, last and day", () => {
	const { meta: all } = derive(prompt("hi"), newSession(), { now: WED_NOON, meta: {} });
	const meta = { lastPromptAt: all.lastPromptAt, lastActiveDay: all.lastActiveDay, firstPromptAt: all.firstPromptAt };
	assert.deepEqual(meta, { lastPromptAt: String(WED_NOON.getTime()), lastActiveDay: "2026-12-16", firstPromptAt: String(WED_NOON.getTime()) });
	const again = derive(prompt("hi"), newSession(), { now: WED_NOON, meta: { firstPromptAt: 1 } });
	assert.equal(again.meta.firstPromptAt, undefined);
});

test("comeback and anniversary at their day boundaries", () => {
	const day = 86_400_000;
	const now = WED_NOON.getTime();
	assert.ok(!step(newSession(), prompt("hi"), { meta: { lastPromptAt: now - 13 * day } }).includes("comeback"));
	assert.ok(step(newSession(), prompt("hi"), { meta: { lastPromptAt: now - 14 * day } }).includes("comeback"));
	assert.ok(step(newSession(), prompt("hi"), { meta: { firstPromptAt: now - 365 * day } }).includes("anniversary"));
	assert.ok(!step(newSession(), prompt("hi"), { meta: { firstPromptAt: now - 364 * day } }).includes("anniversary"));
});

test("roast.caps on the third shout", () => {
	const s = newSession();
	const shout = prompt("WHY IS THIS STILL BROKEN AGAIN");
	assert.ok(step(s, shout).includes("prompt.caps"));
	assert.ok(!step(s, shout).includes("roast.caps"));
	assert.ok(step(s, shout).includes("roast.caps"));
});

test("tool facts and tool.new", () => {
	const s = newSession();
	const f = step(s, tool("read", true, { ms: 300_000 }));
	for (const k of ["tool", "tool.new", "tool.ok", "read.ok", "tool.long"]) assert.ok(f.includes(k), k);
	assert.ok(!step(s, tool("read", true, { ms: 299_999 })).includes("tool.new"));
	const slowErr = step(s, tool("read", false, { ms: 300_000 }));
	assert.ok(slowErr.includes("tool.err") && !slowErr.includes("tool.long"));
	for (const [name, fact] of [["grep", "search.ok"], ["web_fetch", "web.ok"], ["Agent", "delegate.ok"], ["ask_user_question", "ask.ok"], ["memory_add", "memory.write"], ["write", "edit.ok"]]) {
		assert.ok(step(s, tool(name)).includes(fact), name);
		assert.ok(!step(s, tool(name, false)).includes(fact), `${name} failed`);
	}
});

test("streak.200 at 200, reset by an error at 199; streak.1000", () => {
	const s = newSession();
	for (let i = 0; i < 199; i++) step(s, tool("read"));
	step(s, tool("read", false));
	for (let i = 0; i < 199; i++) assert.ok(!step(s, tool("read")).includes("streak.200"));
	assert.ok(step(s, tool("read")).includes("streak.200"));
	for (let i = 200; i < 999; i++) step(s, tool("read"));
	assert.ok(step(s, tool("read")).includes("streak.1000"));
});

test("roast.error-wall at the tenth error in a row", () => {
	const s = newSession();
	for (let i = 0; i < 9; i++) assert.ok(!step(s, tool("read", false)).includes("roast.error-wall"));
	assert.ok(step(s, tool("read", false)).includes("roast.error-wall"));
});

test("roast.edit-loop at 50 edits of one path", () => {
	const s = newSession();
	step(s, tool("read"));
	for (let i = 0; i < 49; i++) assert.ok(!step(s, tool("edit", true, { path: "a.ts" })).includes("roast.edit-loop"));
	step(s, tool("edit", true, { path: "b.ts" }));
	assert.ok(step(s, tool("edit", true, { path: "a.ts" })).includes("roast.edit-loop"));
	const unknown = newSession();
	for (let i = 0; i < 60; i++) assert.ok(!step(unknown, tool("edit")).includes("roast.edit-loop"));
});

test("roast.no-read on the fifth edit before any read", () => {
	const s = newSession();
	for (let i = 0; i < 4; i++) assert.ok(!step(s, tool("edit", true, { path: "x" })).includes("roast.no-read"));
	assert.ok(step(s, tool("edit", true, { path: "x" })).includes("roast.no-read"));
	const r = newSession();
	step(r, tool("read"));
	for (let i = 0; i < 5; i++) assert.ok(!step(r, tool("edit", true, { path: "x" })).includes("roast.no-read"));
});

test("roast.command-loop: five identical failures; a different one resets", () => {
	const s = newSession();
	for (let i = 0; i < 4; i++) step(s, sh("make x", false));
	step(s, sh("make y", false));
	for (let i = 0; i < 4; i++) assert.ok(!step(s, sh("make x", false)).includes("roast.command-loop"));
	assert.ok(step(s, sh("make x", false)).includes("roast.command-loop"));
});

test("test outcomes: fail, recovered, red-green once, first-try", () => {
	const s = newSession();
	assert.ok(step(s, sh("go test ./...", false)).includes("test.fail"));
	step(s, tool("edit", true, { path: "x" }));
	const f = step(s, sh("go test ./..."));
	for (const k of ["test.pass", "test.recovered", "red-green", "bash.ok"]) assert.ok(f.includes(k), k);
	step(s, sh("go test ./...", false));
	assert.ok(!step(s, sh("go test ./...")).includes("red-green"));

	const nine = newSession();
	for (let i = 0; i < 9; i++) step(nine, tool("edit", true, { path: "x" }));
	assert.ok(!step(nine, sh("go test ./...")).includes("first-try"));
	const ten = newSession();
	for (let i = 0; i < 10; i++) step(ten, tool("edit", true, { path: "x" }));
	assert.ok(step(ten, sh("go test ./...")).includes("first-try"));
	assert.ok(!step(ten, sh("go test ./...")).includes("first-try"));
});

test("lint, build whisper, piped silence", () => {
	const s = newSession();
	assert.ok(step(s, sh("golangci-lint run")).includes("lint.pass"));
	for (let i = 0; i < 3; i++) assert.ok(step(s, sh("go build ./...", false)).includes("build.fail"));
	const f = step(s, sh("go build ./..."));
	assert.ok(f.includes("build.pass") && f.includes("build.whisper"));
	assert.ok(!step(s, sh("go build ./... | tail")).includes("build.pass"));
	const two = newSession();
	step(two, sh("go build ./...", false));
	step(two, sh("go build ./...", false));
	assert.ok(!step(two, sh("go build ./...")).includes("build.whisper"));
});

test("git, pr and bash search facts only on success", () => {
	const s = newSession();
	assert.ok(step(s, sh("git commit -m x")).includes("commit.ok"));
	assert.ok(!step(s, sh("git commit -m x", false)).includes("commit.ok"));
	assert.ok(step(s, sh("gh pr create --fill")).includes("pr.ok"));
	assert.ok(step(s, sh("rg foo")).includes("search.ok"));
	assert.deepEqual(step(s, sh("git push")).filter((f) => f.startsWith("push")), ["push.ok"]);
	assert.ok(step(s, sh("git push"), { now: new Date(2026, 11, 18, 16) }).includes("push.friday"));
	assert.ok(!step(s, sh("git push"), { now: new Date(2026, 11, 18, 15) }).includes("push.friday"));
	assert.ok(step(s, sh("git push"), { now: new Date(2026, 11, 16, 2) }).includes("push.night"));
});

test("turn facts and just-one-thing at turn 40 after a lead word", () => {
	const s = newSession();
	step(s, prompt("just a quick fix"));
	assert.ok(step(s, { kind: "turn", tools: 5, text: "", thinking: 0, stop: "stop" }).includes("turn.wide"));
	assert.ok(!step(s, { kind: "turn", tools: 4, text: "", thinking: 0, stop: "stop" }).includes("turn.wide"));
	for (let i = 2; i < 38; i++) step(s, { kind: "turn", tools: 0, text: "", thinking: 0, stop: "stop" });
	assert.ok(!step(s, { kind: "turn", tools: 0, text: "", thinking: 0, stop: "stop" }).includes("just-one-thing"));
	assert.ok(step(s, { kind: "turn", tools: 0, text: "", thinking: 0, stop: "stop" }).includes("just-one-thing"));
	const plain = newSession();
	step(plain, prompt("fix it"));
	for (let i = 0; i < 40; i++) assert.ok(!step(plain, { kind: "turn", tools: 0, text: "", thinking: 0, stop: "stop" }).includes("just-one-thing"));
});

test("settled: abort and once-per-session roasts fired twice", () => {
	const s = newSession();
	assert.deepEqual(step(s, { kind: "settled", aborted: true }), ["abort"]);
	for (let i = 0; i < 30; i++) step(s, { kind: "turn", tools: 0, text: "", thinking: 0, stop: "stop" });
	for (let i = 0; i < 50; i++) step(s, tool("edit", true, { path: String(i) }));
	const f = step(s, { kind: "settled", aborted: false });
	assert.ok(f.includes("roast.no-tests") && f.includes("roast.no-commit"));
	assert.deepEqual(step(s, { kind: "settled", aborted: false }), []);

	const tested = newSession();
	for (let i = 0; i < 30; i++) step(tested, { kind: "turn", tools: 0, text: "", thinking: 0, stop: "stop" });
	for (let i = 0; i < 3; i++) step(tested, tool("edit", true, { path: "x" }));
	step(tested, sh("go test ./...", false));
	assert.ok(!step(tested, { kind: "settled", aborted: false }).includes("roast.no-tests"));
});

test("shutdown quickie needs exactly one turn and at most two tools", () => {
	const s = newSession();
	step(s, { kind: "turn", tools: 0, text: "", thinking: 0, stop: "stop" });
	step(s, tool("read"));
	step(s, tool("read"));
	assert.deepEqual(step(s, { kind: "shutdown" }), ["session.quickie"]);
	step(s, tool("read"));
	assert.deepEqual(step(s, { kind: "shutdown" }), []);
	assert.deepEqual(step(newSession(), { kind: "shutdown" }), []);
});

test("compact, fork, tree, model, ubash", () => {
	const s = newSession();
	assert.deepEqual(step(s, { kind: "compact", reason: "manual" }), ["compact"]);
	assert.deepEqual(step(s, { kind: "compact", reason: "overflow" }), ["compact"]);
	assert.deepEqual(step(s, { kind: "fork" }), ["fork"]);
	assert.deepEqual(step(s, { kind: "tree" }), ["tree"]);
	assert.deepEqual(step(s, { kind: "model", id: "p/m" }), ["model.switch"]);
	assert.deepEqual(step(s, { kind: "ubash", command: "git push" }).sort(), ["push.ok", "ubash"]);
	for (const sig of [{ kind: "start", reason: "new" }, { kind: "compact-failed" }, { kind: "thinking", level: "high" }, { kind: "mcp" }, { kind: "ui", what: "note" }] as Signal[]) {
		assert.deepEqual(step(s, sig), [], sig.kind);
	}
});

after(() => {
	assert.deepEqual([...seen].sort(), [...LEGACY_FACTS].sort());
});
