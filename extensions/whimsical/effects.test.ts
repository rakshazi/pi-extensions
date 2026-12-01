import assert from "node:assert/strict";
import { test } from "node:test";

import {
	beamBar,
	beamWidget,
	burstWidget,
	previewWidget,
	rainbow,
	sfx,
	spinnerFrame,
	stripAnsi,
} from "./effects.ts";

test("rainbow paints every code point and strips back to the text", () => {
	assert.equal(stripAnsi(rainbow("hello", 3)), "hello");
});

test("beamBar is exactly eighteen visible characters and moves with the tick", () => {
	assert.equal([...stripAnsi(beamBar(0))].length, 18);
	assert.notEqual(beamBar(0), beamBar(5));
	assert.equal([...stripAnsi(beamBar(11, 9))].length, 9);
});

test("a spinner frame is one visible character", () => {
	for (const tick of [0, 3, 7, 8, 99]) {
		assert.equal([...stripAnsi(spinnerFrame(tick))].length, 1);
	}
});

test("the beam widget reports the run and carries the title", () => {
	const widget = beamWidget(0, { turns: 4, casts: 7 });
	assert.equal(widget.length, 2);
	const line1 = stripAnsi(widget[0]);
	const line2 = stripAnsi(widget[1]);
	assert.match(line1, /JAPANEESINGU/);
	assert.match(line1, /BIIMU/);
	assert.match(line1, /⚡/);
	assert.match(line2, /turn 4/);
	assert.match(line2, /7 spells cast/);
	assert.ok(line2.includes(sfx(0)));
});

test("the burst card celebrates or fizzles", () => {
	const done = stripAnsi(burstWidget(0, { turns: 2, casts: 3 }, false).join("\n"));
	assert.match(done, /BOOOM!/);
	assert.match(done, /isekai complete!/);

	const aborted = stripAnsi(burstWidget(0, { turns: 1, casts: 1 }, true).join("\n"));
	assert.match(aborted, /BOOOM!/);
	assert.match(aborted, /the beam fizzled\.\.\./);
	assert.match(aborted, /1 turn/);
	assert.match(aborted, /1 spell cast/);
});

test("the preview shows every sample under its header", () => {
	const samples = ["alpha", "beta", "gamma"];
	const lines = previewWidget(samples, 2);
	const plain = stripAnsi(lines.join("\n"));
	assert.match(plain, /WHIMSICAL PREVIEW/);
	for (const sample of samples) assert.ok(plain.includes(sample), sample);
});
