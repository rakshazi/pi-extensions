import { test } from "node:test";
import assert from "node:assert/strict";
import { CATALOG } from "../catalog/index.ts";
import { bar, headline, rowProgress, rowText, tally } from "../ui/rows.ts";

const both = (r: { title: string; body: string }) => `${r.title}\n${r.body}`;

test("a locked secret reveals only its clue", () => {
	const secrets = CATALOG.filter((a) => a.visibility === "secret");
	assert.ok(secrets.length >= 18);
	for (const a of secrets) {
		const text = both(rowText(a, false));
		assert.ok(!text.includes(a.title), `${a.id} title`);
		assert.ok(!text.includes(a.description), `${a.id} description`);
		assert.ok(!text.includes(a.flavor), `${a.id} flavor`);
		assert.ok(text.includes(a.clue!), `${a.id} clue`);
	}
});

test("a locked hinted row shows title and clue, never the description", () => {
	for (const a of CATALOG.filter((x) => x.visibility === "hinted")) {
		const text = both(rowText(a, false));
		assert.ok(text.includes(a.title) && text.includes(a.clue!), a.id);
		assert.ok(!text.includes(a.description), a.id);
	}
});

test("an unlocked row shows title and description; no row text carries the flavor", () => {
	for (const a of CATALOG) {
		const text = both(rowText(a, true));
		assert.ok(text.includes(a.title) && text.includes(a.description), a.id);
		for (const unlocked of [true, false]) assert.ok(!both(rowText(a, unlocked)).includes(a.flavor), a.id);
	}
});

test("progress shows on locked non-secret rows only", () => {
	const p = () => ({ have: 1, need: 2 });
	for (const a of CATALOG) {
		assert.equal(rowProgress(a, true, p), undefined, a.id);
		assert.equal(rowProgress(a, false, p) === undefined, a.visibility === "secret", a.id);
	}
});

test("headline counts core and roasts apart, and drops roasts when they are off", () => {
	const t = tally(CATALOG, new Map([[CATALOG[0].id, {}],[CATALOG.find((a) => a.roast)!.id, {}], ["gone-id", {}]]));
	const core = CATALOG.filter((a) => !a.roast).length;
	assert.equal(headline(t, true), `Achievements 1/${core} · Roasts 1/${CATALOG.length - core}`);
	assert.equal(headline(t, false), `Achievements 1/${core}`);
});

test("progress bar fills proportionally and caps at full", () => {
	assert.equal(bar(0, 10, 10), "░".repeat(10));
	assert.equal(bar(5, 10, 10), "█".repeat(5) + "░".repeat(5));
	assert.equal(bar(50, 10, 10), "█".repeat(10));
	assert.equal(bar(4500, 9001, 20).length, 20);
});
