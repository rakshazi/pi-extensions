import { test } from "node:test";
import assert from "node:assert/strict";
import { navigate, newNav, type Action } from "../ui/nav.ts";

const drive = (acts: Action[], tabs = 3, rows = 100, span = 10) => {
	const s = newNav();
	const events = acts.flatMap((a) => navigate(s, a, tabs, rows, span));
	return { s, events };
};

test("paging moves a span and clamps at both ends", () => {
	assert.equal(drive(["pageDown", "pageDown"]).s.sel, 20);
	assert.equal(drive(["pageDown", "pageUp", "pageUp"]).s.sel, 0);
	assert.equal(drive(["end", "pageUp"]).s.sel, 89);
	assert.equal(drive(["end", "down", "pageDown"]).s.sel, 99);
	assert.equal(drive(["end", "home"]).s.sel, 0);
	assert.equal(drive(["down", "down", "up"]).s.sel, 1);
	assert.equal(drive(["up"]).s.sel, 0);
});

test("switching tabs wraps both ways and resets the cursor", () => {
	const { s } = drive(["end", "prev"]);
	assert.deepEqual([s.tab, s.sel, s.top], [2, 0, 0]);
	assert.equal(drive(["next", "next", "next"]).s.tab, 0);
});

test("tour fires once, when the last unseen tab is entered", () => {
	assert.deepEqual(drive(["next"]).events, []);
	assert.deepEqual(drive(["next", "next"]).events, ["tour"]);
	assert.deepEqual(drive(["prev", "next", "next", "next", "next"]).events, ["tour"]);
	assert.deepEqual(drive(["next", "next", "next", "next"]).events, ["tour"]);
});

test("bottom fires once, when a move lands on the last row", () => {
	assert.deepEqual(drive(["pageDown"]).events, []);
	assert.deepEqual(drive(["end"]).events, ["bottom"]);
	assert.deepEqual(drive(["end", "up", "down", "end"]).events, ["bottom"]);
	assert.deepEqual(drive(["pageDown"], 3, 5).events, ["bottom"], "a page past the end clamps onto it");
	assert.deepEqual(drive(["end", "next"]).events, ["bottom"], "a tab switch never counts as reaching the bottom");
});
