import assert from "node:assert/strict";
import { test } from "node:test";

import { STANDARD_MESSAGES } from "./messages.ts";

test("the bundled pool holds at least forty messages", () => {
	assert.ok(STANDARD_MESSAGES.length >= 40);
});

test("every bundled message is unique", () => {
	assert.equal(new Set(STANDARD_MESSAGES).size, STANDARD_MESSAGES.length);
});

test("every bundled message is one short line of visible text", () => {
	for (const message of STANDARD_MESSAGES) {
		assert.ok(message.length >= 1 && message.length <= 100, message);
		assert.equal(/[\r\n]/.test(message), false, message);
		assert.equal(/[\x00-\x1f\x7f-\x9f]/.test(message), false, message);
	}
});
