import { test } from "node:test";
import assert from "node:assert/strict";
import { CATALOG } from "../catalog/index.ts";
import type { Achievement } from "../core/types.ts";
import { GOLD, RARITY_RGB, bandFrame, tierOf, type Paint, type RGB } from "../ui/frames.ts";

const vw = (s: string) => [...s].length;
const cut = (s: string, w: number) => [...s].slice(0, Math.max(0, w)).join("");
const plain: Paint = (_rgb, text) => text;
const sample = (tier: string) => CATALOG.find((a) => tierOf(a) === tier)!;
const TIERS = ["common", "rare", "epic", "legendary", "roast"];
const ROWS: Record<string, number> = { common: 3, rare: 4, epic: 4, legendary: 4, roast: 4 };

test("every line is exactly the width, for every tier, width and tick", () => {
	for (const tier of TIERS) {
		for (const width of [0, 1, 5, 7, 8, 40, 59, 60, 80, 200]) {
			for (const tick of [0, 5, 50]) {
				const lines = bandFrame({ a: sample(tier), width, tick, paint: plain, vw, cut });
				assert.equal(lines.length, ROWS[tier], `${tier} rows`);
				for (const l of lines) assert.equal(vw(l), width, `${tier} w=${width} t=${tick}: ${l}`);
			}
		}
	}
});

test("header text and rarity label", () => {
	const epic = bandFrame({ a: sample("epic"), width: 80, tick: 0, paint: plain, vw, cut });
	assert.match(epic[0], /✦ ACHIEVEMENT UNLOCKED ✦.*EPIC/);
	const roast = bandFrame({ a: sample("roast"), width: 80, tick: 0, paint: plain, vw, cut });
	assert.match(roast[0], /✦ ROASTED ✦.*ROAST/);
});

test("header text goes out in one paint call", () => {
	const texts: string[] = [];
	bandFrame({ a: sample("rare"), width: 80, tick: 0, paint: (_r, t) => (texts.push(t), t), vw, cut });
	assert.ok(texts.includes("✦ ACHIEVEMENT UNLOCKED ✦"));
});

test("under 60 columns the description is dropped", () => {
	const a = sample("rare");
	assert.ok(bandFrame({ a, width: 59, tick: 0, paint: plain, vw, cut })[1].indexOf(a.description) === -1);
	assert.ok(bandFrame({ a, width: 120, tick: 0, paint: plain, vw, cut })[1].includes(a.description));
});

test("a 300-character title is cut to fit", () => {
	const a: Achievement = { ...sample("common"), title: "T".repeat(300) };
	for (const l of bandFrame({ a, width: 80, tick: 0, paint: plain, vw, cut })) assert.equal(vw(l), 80);
});

function borderColors(a: Achievement, tick: number): string[] {
	const out: string[] = [];
	const paint: Paint = (rgb, text) => {
		if (/^[─│╭╮╰╯]$/.test(text)) out.push(String(rgb));
		return text;
	};
	bandFrame({ a, width: 80, tick, paint, vw, cut });
	return out;
}

test("rare, epic and legendary borders move between ticks; common rests after its sweep", () => {
	for (const tier of ["rare", "epic", "legendary"]) {
		assert.notDeepEqual(borderColors(sample(tier), 0), borderColors(sample(tier), 5), tier);
		assert.ok(new Set(borderColors(sample(tier), 3)).size >= 10, `${tier} gradient`);
	}
	const common = sample("common");
	assert.ok(new Set(borderColors(common, 5)).size > 1, "common sweep visible mid-way");
	assert.deepEqual(new Set(borderColors(common, 50)), new Set([String(RARITY_RGB.common)]));
});

test("epic and legendary sparkle; legendary sparkles are gold", () => {
	const glyphs = (a: Achievement, tick: number) => {
		const out: Array<[string, RGB | undefined]> = [];
		bandFrame({ a, width: 80, tick, paint: (rgb, t) => (/^[✦✧⋆·]$/.test(t) && out.push([t, rgb]), t), vw, cut });
		return out;
	};
	assert.ok(glyphs(sample("epic"), 4).length > 0);
	const legend = glyphs(sample("legendary"), 4);
	assert.ok(legend.length > 0 && legend.every(([, rgb]) => rgb === GOLD));
	assert.equal(glyphs(sample("rare"), 4).length, 0);
});
