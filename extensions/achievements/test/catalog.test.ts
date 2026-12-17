import { test } from "node:test";
import assert from "node:assert/strict";
import { CATALOG, byId } from "../catalog/index.ts";
import { AMOUNT_FACTS, FACTS } from "../core/facts.ts";
import type { Category } from "../core/types.ts";

const core = CATALOG.filter((a) => !a.roast);
const roasts = CATALOG.filter((a) => a.roast);
const factRules = CATALOG.flatMap((a) => ("fact" in a.rule ? [{ a, r: a.rule }] : []));

// each phase raises its category to 100
const TARGET: Record<Category, number> = { "first-steps": 100, craft: 100, shipping: 100, quality: 100, sessions: 100, style: 100, meta: 100, roasts: 77 };

test("every category holds its target count", () => {
	for (const [cat, n] of Object.entries(TARGET)) assert.equal(CATALOG.filter((a) => a.category === cat).length, n, cat);
});

test("a category at 100 splits 45/35/15/5 by rarity with 20 to 30 secrets", () => {
	for (const [cat, n] of Object.entries(TARGET)) {
		if (n !== 100 || cat === "roasts") continue;
		const entries = core.filter((a) => a.category === cat);
		const by = (r: string) => entries.filter((a) => a.rarity === r).length;
		assert.deepEqual([by("common"), by("rare"), by("epic"), by("legendary")], [45, 35, 15, 5], cat);
		const secrets = entries.filter((a) => a.visibility === "secret").length;
		assert.ok(secrets >= 20 && secrets <= 30, `${cat}: ${secrets} secrets`);
	}
});

// the shapes a catalog drifts into when nobody is looking, each with its cap per category
const SHAPES: [name: string, cap: number, test: (f: string) => boolean][] = [
	["two-beat", 30, (f) => !/[?!:;`$/=(){}]|(^|\s)['"]|['"](\s|$)/.test(f) && f.split(/(?<=\.)\s+/).length === 2],
	["number opener", 20, (f) => /^(an? |one )?(\d+ |(one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|forty|fifty|hundred|thousand|million|billion)\b)/i.test(f)],
];

const WORD: Record<number, string> = { 10: "ten", 25: "twenty-five", 50: "fifty", 100: "hundred", 1000: "thousand", 10000: "ten thousand", 100000: "hundred thousand", 1000000: "million", 1000000000: "billion" };
const restates = (gte: number, f: string) => [String(gte), gte.toLocaleString("en-US"), WORD[gte]].some((w) => w !== undefined && new RegExp(`\\b${w}\\b`, "i").test(f));

test("a category at 100 restates a threshold in at most 5 flavors, where the number is the joke", () => {
	for (const [cat, n] of Object.entries(TARGET)) {
		if (n !== 100 || cat === "roasts") continue;
		const hits = factRules.filter(({ a, r }) => a.category === cat && r.gte >= 10 && restates(r.gte, a.flavor)).map(({ a }) => a.id);
		assert.ok(hits.length <= 5, `${cat}: ${hits.join(", ")}`);
	}
});

test("a category at 100 caps each drift shape and never puts two in a row", () => {
	for (const [cat, n] of Object.entries(TARGET)) {
		if (n !== 100 || cat === "roasts") continue;
		const flavors = core.filter((a) => a.category === cat).map((a) => a.flavor);
		for (const [name, cap, is] of SHAPES) {
			assert.ok(flavors.filter(is).length <= cap, `${cat}: ${flavors.filter(is).length} ${name} flavors`);
			for (let i = 1; i < flavors.length; i++) assert.ok(!(is(flavors[i]) && is(flavors[i - 1])), `${cat} ${name}: "${flavors[i - 1]}" then "${flavors[i]}"`);
		}
	}
});

test("every First Steps rule is a lifetime one-shot on its own fact", () => {
	const seen = new Set<string>();
	for (const a of CATALOG.filter((x) => x.category === "first-steps")) {
		assert.ok("fact" in a.rule, a.id);
		const { fact, scope, gte } = a.rule as { fact: string; scope: string; gte: number };
		assert.deepEqual({ scope, gte }, { scope: "life", gte: 1 }, a.id);
		assert.ok(!seen.has(fact), `${a.id}: ${fact} shared`);
		seen.add(fact);
	}
});

test("ids, titles and flavors are unique", () => {
	for (const k of ["id", "title", "flavor"] as const) {
		const dup = CATALOG.map((a) => a[k]).filter((v, i, all) => all.indexOf(v) !== i);
		assert.deepEqual(dup, [], k);
	}
	assert.equal(byId.size, CATALOG.length);
});

test("copy fits its lengths", () => {
	for (const a of CATALOG) {
		assert.ok(a.title.length <= 34, `${a.id} title`);
		assert.ok(a.description.length <= 90, `${a.id} description`);
		assert.ok((a.clue ?? "").length <= 70, `${a.id} clue`);
		assert.ok(a.flavor.length <= 110, `${a.id} flavor`);
	}
});

test("at most 4 lifetime and 2 session rules per fact", () => {
	const n = new Map<string, number>();
	for (const { r } of factRules) n.set(`${r.scope}:${r.fact}`, (n.get(`${r.scope}:${r.fact}`) ?? 0) + 1);
	for (const [k, v] of n) assert.ok(v <= (k.startsWith("life:") ? 4 : 2), `${k}: ${v}`);
});

test("a counted rule shows its number in the description", () => {
	for (const { a, r } of factRules) {
		if (r.gte < 10 || AMOUNT_FACTS.includes(r.fact) || a.id === "model-polyamory") continue;
		const shown = [String(r.gte), r.gte.toLocaleString("en-US")];
		assert.ok(shown.some((s) => a.description.includes(s)), `${a.id}: ${r.gte}`);
	}
});

test("roasts are common, in the roasts category, and only roasts are", () => {
	for (const a of roasts) assert.ok(a.category === "roasts" && a.rarity === "common", a.id);
	for (const a of core) assert.notEqual(a.category, "roasts", a.id);
});

test("only a roast counts roasts", () => {
	for (const a of CATALOG) {
		const r = a.rule;
		if (("meta" in r && (r.meta === "count" || r.meta === "all") && r.of === "roasts")) assert.ok(a.roast, a.id);
	}
});

test("every count and each rung fits inside its pool", () => {
	const size = (pool: string) => {
		if (pool === "roasts") return roasts.length;
		if (pool === "core") return core.length;
		if (pool === "legendary") return core.filter((a) => a.rarity === "legendary" && a.category !== "meta").length;
		return core.filter((a) => a.visibility === pool || a.rarity === pool || a.category === pool).length;
	};
	for (const a of CATALOG) {
		const r = a.rule;
		if (!("meta" in r)) continue;
		if (r.meta === "count") assert.ok(r.gte < size(r.of), `${a.id}: ${r.gte} of ${size(r.of)}`);
		if (r.meta === "each") {
			const pools = r.by === "category" ? Object.keys(TARGET).filter((c) => c !== "roasts") : ["common", "rare", "epic", "legendary"];
			assert.ok(r.gte < Math.min(...pools.map(size)), `${a.id}: ${r.gte}`);
		}
	}
});

test("hinted and secret entries carry a clue", () => {
	for (const a of CATALOG) if (a.visibility !== "visible") assert.ok(a.clue, a.id);
});

test("every fact rule names an emitted fact", () => {
	for (const a of CATALOG) {
		if (!("fact" in a.rule)) continue;
		assert.ok(FACTS.includes(a.rule.fact), `${a.id}: ${a.rule.fact}`);
		assert.ok(Number.isInteger(a.rule.gte) && a.rule.gte >= 1, `${a.id}: gte`);
		assert.ok(a.rule.scope === "life" || a.rule.scope === "session", `${a.id}: scope`);
	}
});

test("every any rule names emitted facts and asks for no more than it lists", () => {
	for (const a of CATALOG) {
		if (!("any" in a.rule)) continue;
		for (const f of a.rule.any) assert.ok(FACTS.includes(f), `${a.id}: ${f}`);
		assert.ok(a.rule.gte >= 1 && a.rule.gte <= a.rule.any.length, `${a.id}: gte`);
	}
});

test("every fact but the plumbing ones is used", () => {
	const used = new Set(CATALOG.flatMap((a) => ("fact" in a.rule ? [a.rule.fact] : "any" in a.rule ? a.rule.any : [])));
	const plumbing = ["tool.ok", "tool.err", "test.fail", "build.pass", "build.fail", "ubash"];
	assert.deepEqual(FACTS.filter((f) => !used.has(f) && !plumbing.includes(f)), []);
});

test("the two tributes are legendary and sit just past their numbers", () => {
	assert.deepEqual(byId.get("over-9000")?.rule, { fact: "prompt", scope: "life", gte: 9001 });
	assert.deepEqual(byId.get("100500")?.rule, { fact: "tool", scope: "life", gte: 100500 });
	for (const id of ["over-9000", "100500"]) assert.equal(byId.get(id)?.rarity, "legendary", id);
});

test("copy carries no en or em dash", () => {
	for (const a of CATALOG) {
		for (const text of [a.title, a.description, a.clue ?? "", a.flavor]) assert.ok(!/[\u2013\u2014]/.test(text), a.id);
	}
});
