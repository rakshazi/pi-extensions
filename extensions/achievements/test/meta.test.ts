import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEngine } from "../core/engine.ts";
import { newSession, type SessionState } from "../core/facts.ts";
import { openStore } from "../core/store.ts";
import type { Achievement, Category, Rule, Signal } from "../core/types.ts";

const NOW = new Date(2026, 11, 16, 12);
const DAY = 86_400_000;
const prompt: Signal = { kind: "prompt", text: "hi", images: 0 };
const tree: Signal = { kind: "tree" };
const entry = (id: string, rule: Rule, extra: Partial<Achievement> = {}): Achievement => ({
	id, title: id, category: "craft", rarity: "common", visibility: "visible", description: id, flavor: id, rule, ...extra,
});
const roast = (id: string, rule: Rule) => entry(id, rule, { roast: true, category: "roasts" });
const MAIN: Category[] = ["first-steps", "craft", "shipping", "quality", "sessions", "style", "meta"];

// seed: id to unlock time, stored before the signal runs
function run(catalog: Achievement[], signal: Signal, seed: Record<string, number> = {}, session: SessionState = newSession()) {
	const store = openStore(mkdtempSync(join(tmpdir(), "ach-meta-")));
	for (const [id, at] of Object.entries(seed)) store.unlock(id, at, true);
	const e = createEngine({ store, catalog, roasts: true });
	return { got: e.handle(signal, session, NOW).map((u) => u.id).sort(), e, store, session };
}

test("any: counts distinct listed facts ever seen", () => {
	const catalog = [entry("two-of", { any: ["fork", "tree", "compact"], gte: 2 })];
	const store = openStore(mkdtempSync(join(tmpdir(), "ach-meta-")));
	const e = createEngine({ store, catalog, roasts: true });
	const s = newSession();
	assert.deepEqual(e.handle({ kind: "fork" }, s, NOW), []);
	assert.deepEqual(e.handle({ kind: "fork" }, s, NOW), [], "the same fact twice is still one");
	assert.deepEqual(e.progress(catalog[0], s), { have: 1, need: 2 });
	assert.deepEqual(e.handle(tree, s, NOW).map((u) => u.id), ["two-of"]);
});

test("count: pool roasts ignores core unlocks, core pools ignore roasts", () => {
	assert.deepEqual(run([entry("c", { fact: "prompt", scope: "life", gte: 1 }), roast("mr", { meta: "count", of: "roasts", gte: 1 })], prompt).got, ["c"]);
	assert.deepEqual(run([roast("r", { fact: "prompt", scope: "life", gte: 1 }), roast("mr", { meta: "count", of: "roasts", gte: 1 })], prompt).got, ["mr", "r"]);
	assert.deepEqual(run([roast("r", { fact: "prompt", scope: "life", gte: 1 }), entry("mc", { meta: "count", of: "core", gte: 1 })], prompt).got, ["r"]);
});

test("count: visibility, rarity and category pools at N-1 and N", () => {
	const seeded = [
		entry("s1", { fact: "x", scope: "life", gte: 1 }, { visibility: "secret", rarity: "epic", category: "style" }),
		entry("s2", { fact: "x", scope: "life", gte: 1 }, { visibility: "secret", rarity: "epic", category: "style" }),
		entry("h1", { fact: "x", scope: "life", gte: 1 }, { visibility: "hinted", rarity: "rare" }),
		entry("l1", { fact: "x", scope: "life", gte: 1 }, { rarity: "legendary" }),
		entry("l2", { fact: "x", scope: "life", gte: 1 }, { rarity: "legendary", category: "meta" }),
	];
	const seed = { s1: 0, s2: 0, h1: 0, l1: 0, l2: 0 };
	const cases: [Rule & { meta: "count" }, boolean][] = [
		[{ meta: "count", of: "secret", gte: 2 }, true], [{ meta: "count", of: "secret", gte: 3 }, false],
		[{ meta: "count", of: "hinted", gte: 1 }, true], [{ meta: "count", of: "hinted", gte: 2 }, false],
		[{ meta: "count", of: "epic", gte: 2 }, true], [{ meta: "count", of: "rare", gte: 2 }, false],
		[{ meta: "count", of: "style", gte: 2 }, true], [{ meta: "count", of: "style", gte: 3 }, false],
		[{ meta: "count", of: "legendary", gte: 1 }, true], [{ meta: "count", of: "legendary", gte: 2 }, false],
	];
	for (const [rule, fires] of cases) {
		const m = entry("m", rule, { category: "meta" });
		const { got, e, session } = run([...seeded, m], tree, seed);
		assert.equal(got.includes("m"), fires, JSON.stringify(rule));
		if (!fires) assert.deepEqual(e.progress(m, session), { have: rule.gte - 1, need: rule.gte }, JSON.stringify(rule));
	}
});

test("all with of: every other entry of that category", () => {
	const catalog = [
		entry("a", { fact: "prompt", scope: "life", gte: 1 }),
		entry("b", { fact: "tree", scope: "life", gte: 1 }),
		entry("elsewhere", { fact: "fork", scope: "life", gte: 1 }, { category: "style" }),
		entry("all-craft", { meta: "all", of: "craft" }, { category: "meta" }),
		roast("all-roasts", { meta: "all", of: "roasts" }),
		roast("r", { fact: "tree", scope: "life", gte: 1 }),
	];
	assert.deepEqual(run(catalog, prompt).got, ["a"]);
	assert.deepEqual(run(catalog, tree, { a: 0 }).got, ["all-craft", "all-roasts", "b", "r"]);
});

test("each: the emptiest category or rarity decides", () => {
	const perCat = MAIN.map((c) => entry(`e-${c}`, { fact: c === "craft" ? "prompt" : "x", scope: "life", gte: 1 }, { category: c }));
	const each = entry("each", { meta: "each", by: "category", gte: 1 }, { category: "meta" });
	const seed = Object.fromEntries(perCat.filter((a) => a.category !== "craft").map((a) => [a.id, 0]));
	assert.deepEqual(run([...perCat, each], tree, seed).got, [], "craft is still empty");
	assert.deepEqual(run([...perCat, each], prompt, seed).got, ["e-craft", "each"]);

	const perRar = (["common", "rare", "epic", "legendary"] as const).map((r) => entry(`r-${r}`, { fact: r === "epic" ? "prompt" : "x", scope: "life", gte: 1 }, { rarity: r }));
	const eachR = entry("each-r", { meta: "each", by: "rarity", gte: 1 }, { category: "meta" });
	const seedR = { "r-common": 0, "r-rare": 0, "r-legendary": 0 };
	assert.deepEqual(run([...perRar, eachR], tree, seedR).got, []);
	assert.deepEqual(run([...perRar, eachR], prompt, seedR).got, ["each-r", "r-epic"]);
});

test("window day: only unlocks stamped today count", () => {
	const base = [entry("old", { fact: "x", scope: "life", gte: 1 }), entry("today", { fact: "x", scope: "life", gte: 1 }), entry("p", { fact: "prompt", scope: "life", gte: 1 })];
	const seed = { old: NOW.getTime() - DAY, today: NOW.getTime() - 3_600_000 };
	assert.deepEqual(run([...base, entry("w", { meta: "window", span: "day", gte: 2 }, { category: "meta" })], prompt, seed).got, ["p", "w"]);
	assert.deepEqual(run([...base, entry("w", { meta: "window", span: "day", gte: 3 }, { category: "meta" })], prompt, seed).got, ["p"]);
});

test("window session: unlocks made in this session, across signals", () => {
	const catalog = [
		entry("p", { fact: "prompt", scope: "life", gte: 1 }),
		entry("t", { fact: "tree", scope: "life", gte: 1 }),
		entry("w", { meta: "window", span: "session", gte: 2 }, { category: "meta" }),
	];
	const store = openStore(mkdtempSync(join(tmpdir(), "ach-meta-")));
	store.unlock("seeded", 0, true);
	const e = createEngine({ store, catalog, roasts: true });
	const s = newSession();
	assert.deepEqual(e.handle(prompt, s, NOW).map((u) => u.id), ["p"]);
	assert.deepEqual(e.handle(tree, s, NOW).map((u) => u.id).sort(), ["t", "w"]);
	assert.equal(s.unlocks, 3);
});

test("window signal: three entries crossing on one prompt", () => {
	const three = ["prompt", "session.active", "day.active"].map((f) => entry(f, { fact: f, scope: "life", gte: 1 }));
	const w = entry("w", { meta: "window", span: "signal", gte: 3 }, { category: "meta" });
	assert.deepEqual(run([...three, w], prompt).got, ["day.active", "prompt", "session.active", "w"]);
	assert.deepEqual(run([...three.slice(1), w], prompt).got, ["day.active", "session.active"]);
});

test("streak: consecutive days ending today, broken by a gap", () => {
	const ids = ["d1", "d2", "d3"].map((id) => entry(id, { fact: "x", scope: "life", gte: 1 }));
	const p = entry("p", { fact: "prompt", scope: "life", gte: 1 });
	const s3 = entry("s", { meta: "streak", gte: 3 }, { category: "meta" });
	const t = NOW.getTime();
	assert.deepEqual(run([...ids, p, s3], prompt, { d1: t - DAY, d2: t - 2 * DAY }).got, ["p", "s"]);
	assert.deepEqual(run([...ids, p, s3], prompt, { d1: t - DAY, d3: t - 3 * DAY }).got, ["p"], "a gap day resets it");
});

test("span: days between the earliest and the latest unlock", () => {
	const base = [entry("old", { fact: "x", scope: "life", gte: 1 }), entry("p", { fact: "prompt", scope: "life", gte: 1 })];
	const seed = { old: NOW.getTime() - 10 * DAY };
	assert.deepEqual(run([...base, entry("sp", { meta: "span", days: 10 }, { category: "meta" })], prompt, seed).got, ["p", "sp"]);
	assert.deepEqual(run([...base, entry("sp", { meta: "span", days: 11 }, { category: "meta" })], prompt, seed).got, ["p"]);
});

test("a chain of five meta entries resolves in one handle", () => {
	const chain = [1, 2, 3, 4, 5].map((n) => entry(`m${n}`, { meta: "count", of: "core", gte: n }, { category: "meta" }));
	const catalog = [...chain, entry("p", { fact: "prompt", scope: "life", gte: 1 })];
	assert.deepEqual(run(catalog, prompt).got, ["m1", "m2", "m3", "m4", "m5", "p"]);
});

test("store.add accumulates amounts beside bump", () => {
	const store = openStore(mkdtempSync(join(tmpdir(), "ach-meta-")));
	assert.equal(store.add("tokens.out", 700), 700);
	assert.equal(store.add("tokens.out", 300), 1000);
	assert.equal(store.bump(["tokens.out"]).get("tokens.out"), 1001);
	assert.equal(store.get("tokens.out"), 1001);
});
