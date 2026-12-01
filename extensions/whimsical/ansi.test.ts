import assert from "node:assert/strict";
import { test } from "node:test";

import { cleanMessage, stripAnsi } from "./ansi.ts";

test("stripAnsi removes a CSI color sequence", () => {
	assert.equal(stripAnsi("\x1b[31mred\x1b[0m"), "red");
});

test("stripAnsi removes an OSC title sequence", () => {
	assert.equal(stripAnsi("\x1b]0;a title\x07hello"), "hello");
	assert.equal(stripAnsi("\x1b]2;a title\x1b\\hello"), "hello");
});

test("cleanMessage turns a newline into one space", () => {
	assert.equal(cleanMessage("a\nb"), "a b");
});

test("cleanMessage strips CSI and OSC in one pass", () => {
	assert.equal(cleanMessage("\x1b[31m\x1b]0;a title\x07 red \x1b[0m"), "red");
	assert.equal(cleanMessage("  a\t\tb  "), "a b");
});
