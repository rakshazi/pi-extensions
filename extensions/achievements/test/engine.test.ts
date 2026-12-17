import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CATALOG } from "../catalog/index.ts";
import { createEngine } from "../core/engine.ts";
import { newSession } from "../core/facts.ts";
import { openStore } from "../core/store.ts";
import type { Achievement, Rule, Signal } from "../core/types.ts";

const NOW = new Date(2026, 11, 16, 12);
const tmp = () => mkdtempSync(join(tmpdir(), "ach-engine-"));
const entry = (id: string, rule: Rule, extra: Partial<Achievement> = {}): Achievement => ({
	id, title: id, category: "craft", rarity: "common", visibility: "visible", description: id, flavor: id, rule, ...extra,
});
const prompt: Signal = { kind: "prompt", text: "hi", images: 0 };
const turn: Signal = { kind: "turn", tools: 0, text: "", thinking: 0, stop: "stop" };

test("the day streak and the day's session count survive the store between sessions", () => {
	const store = openStore(tmp());
	const e = createEngine({ store, catalog: [entry("s3", { fact: "streak.day3", scope: "life", gte: 1 }), entry("d5", { fact: "day.sessions5", scope: "life", gte: 1 })], roasts: true });
	const got = (d: number, h = 12) => e.handle(prompt, newSession(), new Date(2026, 11, d, h)).map((u) => u.id);
	assert.deepEqual(got(14), []);
	assert.deepEqual(got(15), []);
	assert.deepEqual(got(16), ["s3"]);
	for (const h of [13, 14, 15]) assert.deepEqual(got(16, h), []);
	assert.deepEqual(got(16, 16), ["d5"]);
});

test("a threshold crossing unlocks once", () => {
	const store = openStore(tmp());
	const e = createEngine({ store, catalog: [entry("p", { fact: "prompt", scope: "life", gte: 2 })], roasts: true });
	const s = newSession();
	assert.deepEqual(e.handle(prompt, s, NOW), []);
	assert.deepEqual(e.handle(prompt, s, NOW), [{ id: "p", at: NOW.getTime() }]);
	assert.deepEqual(e.handle(prompt, s, NOW), []);
	assert.equal(store.unlocked().get("p")?.seen, true);
	store.close();
});

test("two stores on one directory crossing together yield one unlock", () => {
	const dir = tmp();
	const catalog = [entry("p", { fact: "prompt", scope: "life", gte: 1 })];
	const a = createEngine({ store: openStore(dir), catalog, roasts: true });
	const b = createEngine({ store: openStore(dir), catalog, roasts: true });
	const total = [...a.handle(prompt, newSession(), NOW), ...b.handle(prompt, newSession(), NOW)];
	assert.equal(total.length, 1);
});

test("a session rule ignores lifetime counts", () => {
	const dir = tmp();
	const catalog = [entry("t", { fact: "turn", scope: "session", gte: 2 })];
	const first = createEngine({ store: openStore(dir), catalog, roasts: true });
	first.handle(turn, newSession(), NOW);
	const e = createEngine({ store: openStore(dir), catalog, roasts: true });
	const s = newSession();
	assert.deepEqual(e.handle(turn, s, NOW), []);
	assert.equal(e.handle(turn, s, NOW).length, 1);
	assert.deepEqual(e.progress(catalog[0], newSession()), { have: 0, need: 2 });
});

test("roasts: false skips roast entries", () => {
	const catalog = [entry("r", { fact: "prompt", scope: "life", gte: 1 }, { roast: true, category: "roasts" })];
	assert.deepEqual(createEngine({ store: openStore(tmp()), catalog, roasts: false }).handle(prompt, newSession(), NOW), []);
	assert.equal(createEngine({ store: openStore(tmp()), catalog, roasts: true }).handle(prompt, newSession(), NOW).length, 1);
});

test("meta rules reach a fixpoint in one signal and ignore roasts", () => {
	const catalog = [
		entry("a", { fact: "prompt", scope: "life", gte: 1 }),
		entry("b", { meta: "count", of: "core", gte: 1 }, { category: "meta" }),
		entry("r", { fact: "prompt", scope: "life", gte: 1 }, { roast: true, category: "roasts" }),
		entry("all", { meta: "all" }, { category: "meta" }),
	];
	const got = createEngine({ store: openStore(tmp()), catalog, roasts: true }).handle(prompt, newSession(), NOW);
	assert.deepEqual(got.map((u) => u.id).sort(), ["a", "all", "b", "r"]);

	const roastOnly = [catalog[2], entry("c", { meta: "count", of: "core", gte: 1 }, { category: "meta" })];
	const none = createEngine({ store: openStore(tmp()), catalog: roastOnly, roasts: true }).handle(prompt, newSession(), NOW);
	assert.deepEqual(none.map((u) => u.id), ["r"]);
});

test("real catalog: collector-10 on the tenth core unlock, roasts never count", () => {
	const core = CATALOG.filter((a) => !a.roast && a.category !== "meta" && a.id !== "first-prompt" && a.id !== "tree-1");
	const roasts = CATALOG.filter((a) => a.roast);

	// tree-1 seeded so the probe tree signal unlocks nothing of its own; core-7 seeded since 9 unlocks already pass it
	const store = openStore(tmp());
	const seeded = [...core.slice(0, 7), ...["tree-1", "core-7"].map((id) => CATALOG.find((a) => a.id === id)!)];
	for (const a of [...seeded, ...roasts]) store.unlock(a.id, 0, true);
	const e = createEngine({ store, catalog: CATALOG, roasts: true });
	assert.ok(!e.handle({ kind: "tree" }, newSession(), NOW).some((u) => u.id === "collector-10"));
	const got = e.handle(prompt, newSession(), NOW).map((u) => u.id);
	for (const id of ["collector-10", "first-prompt"]) assert.ok(got.includes(id), id);
});

test("real catalog: whole-set needs every other core entry", () => {
	const others = CATALOG.filter((a) => !a.roast && a.id !== "whole-set");
	assert.equal(others.length, CATALOG.filter((a) => !a.roast).length - 1);

	// one withheld entry per category: a store per withheld entry costs a second at 700 entries
	const cats = [...new Set(others.map((a) => a.category))];
	const withheld = cats.flatMap((c) => others.filter((a) => a.category === c && a.id !== "first-prompt").slice(0, 1));
	assert.ok(withheld.some((a) => a.category === "meta"));
	for (const missing of withheld) {
		const short = openStore(tmp());
		for (const a of others) if (a.id !== "first-prompt" && a !== missing) short.unlock(a.id, 0, true);
		const got: string[] = createEngine({ store: short, catalog: CATALOG, roasts: true }).handle(prompt, newSession(), NOW).map((u) => u.id);
		const r = missing.rule;
		// a withheld count, all or each entry is derivable from the others, so the fixpoint grants it and then the set
		if ("meta" in r && (r.meta === "count" || r.meta === "all" || r.meta === "each")) assert.ok(got.includes(missing.id), missing.id);
		assert.equal(got.includes("whole-set"), got.includes(missing.id), `whole-set with ${missing.id} locked`);
		short.close();
	}

	const full = openStore(tmp());
	for (const a of others) if (a.id !== "first-prompt") full.unlock(a.id, 0, true);
	const all = createEngine({ store: full, catalog: CATALOG, roasts: true }).handle(prompt, newSession(), NOW);
	assert.deepEqual(all.map((u) => u.id).sort(), ["first-prompt", "whole-set"]);
});

test("real catalog: the roast pool rungs fire on roasts and roasts-all needs every other roast", () => {
	const sins = CATALOG.filter((a) => a.roast && !("meta" in a.rule));
	const run = (seed: Achievement[]) => {
		const store = openStore(tmp());
		for (const a of seed) store.unlock(a.id, 0, true);
		const got = createEngine({ store, catalog: CATALOG, roasts: true }).handle(prompt, newSession(), NOW).map((u) => u.id);
		store.close();
		return got;
	};
	const all = run(sins);
	for (const id of ["roast.roasts-10", "roast.roasts-25", "roast.roasts-50", "roast.roasts-all"]) assert.ok(all.includes(id), id);
	assert.ok(!run(sins.slice(1)).includes("roast.roasts-all"));
	assert.ok(!run(sins.slice(0, 9)).includes("roast.roasts-10"));
});

test("unseen unlocks store seen = 0", () => {
	const store = openStore(tmp());
	const e = createEngine({ store, catalog: [entry("p", { fact: "prompt", scope: "life", gte: 1 })], roasts: true });
	e.handle(prompt, newSession(), NOW, false);
	assert.equal(store.unlocked().get("p")?.seen, false);
	assert.deepEqual(store.markSeen(["p", "absent"]), ["p"]);
	assert.equal(store.unlocked().get("p")?.seen, true);
	assert.deepEqual(store.markSeen(["p"]), [], "a second claimer gets nothing");
});
