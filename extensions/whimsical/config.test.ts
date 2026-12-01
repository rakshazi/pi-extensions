import assert from "node:assert/strict";
import * as path from "node:path";
import { test } from "node:test";

import { CONFIG_FILE, configPath, parseConfig, pickMessage, resolveConfig } from "./config.ts";

test("both valid modes are accepted", () => {
	assert.equal(parseConfig('{"mode":"plain"}').mode, "plain");
	assert.equal(parseConfig('{"mode":"funny"}').mode, "funny");
	assert.deepEqual(parseConfig('{"mode":"plain"}').errors, []);
});

test("a missing mode is simply absent", () => {
	const parsed = parseConfig("{}");
	assert.equal(parsed.mode, undefined);
	assert.deepEqual(parsed.errors, []);
});

test("an invalid mode names the two allowed values", () => {
	const parsed = parseConfig('{"mode":"loud"}');
	assert.equal(parsed.mode, undefined);
	assert.deepEqual(parsed.errors, [`${CONFIG_FILE}: mode must be "plain" or "funny"`]);
});

test("a non-array messages value is rejected", () => {
	const parsed = parseConfig('{"messages":"hello"}');
	assert.equal(parsed.messages, undefined);
	assert.deepEqual(parsed.errors, [`${CONFIG_FILE}: messages must be an array of strings`]);
});

test("mixed empty and duplicate entries are cleaned, counted and deduplicated", () => {
	const parsed = parseConfig(
		JSON.stringify({ messages: [" one ", "one", "", 42, "\x1b[31mtwo\x1b[0m", "two"] }),
	);
	assert.deepEqual(parsed.messages, ["one", "two"]);
	assert.deepEqual(parsed.errors, [`${CONFIG_FILE}: ignored 2 message entries that are empty or not strings`]);
});

test("a list with no usable strings turns messages off and says so", () => {
	const parsed = parseConfig(JSON.stringify({ messages: ["", "  ", 7] }));
	assert.deepEqual(parsed.messages, []);
	assert.deepEqual(parsed.errors, [
		`${CONFIG_FILE}: ignored 3 message entries that are empty or not strings`,
		`${CONFIG_FILE}: messages has no usable strings; messages are off`,
	]);
});

test("a malformed file cannot smuggle an escape sequence into the warning", () => {
	const parsed = parseConfig('{"messages": ["\u001b]0;pwned\u0007"');
	assert.equal(parsed.errors.length, 1);
	assert.match(parsed.errors[0], new RegExp(`^${CONFIG_FILE} is not valid JSON: `));
	assert.equal(parsed.errors[0].includes("\x1b"), false);
	assert.equal(parsed.errors[0].includes("\x07"), false);
});

test("a root that is not an object is rejected", () => {
	assert.deepEqual(parseConfig("[]").errors, [`${CONFIG_FILE} must be a JSON object`]);
	assert.deepEqual(parseConfig("null").errors, [`${CONFIG_FILE} must be a JSON object`]);
	assert.deepEqual(parseConfig('"plain"').errors, [`${CONFIG_FILE} must be a JSON object`]);
});

test("unknown keys are ignored silently", () => {
	const parsed = parseConfig('{"mode":"plain","theme":"sakura","messages":["hi"]}');
	assert.equal(parsed.mode, "plain");
	assert.deepEqual(parsed.messages, ["hi"]);
	assert.deepEqual(parsed.errors, []);
});

test("no config text means the bundled pool, a copy of it, and not configured", () => {
	const bundled = ["one", "two"];
	const resolved = resolveConfig(bundled, undefined);
	assert.deepEqual(resolved, { mode: "plain", messages: ["one", "two"], configured: false, errors: [] });
	assert.notEqual(resolved.messages, bundled);
});

test("config text means configured, with the bundled pool when messages are absent", () => {
	const bundled = ["one", "two"];
	const resolved = resolveConfig(bundled, '{"mode":"funny"}');
	assert.deepEqual(resolved, { mode: "funny", messages: ["one", "two"], configured: true, errors: [] });
	assert.notEqual(resolved.messages, bundled);
});

test("an empty pool has nothing to pick", () => {
	assert.equal(pickMessage([]), undefined);
});

test("a one-message pool always returns that message", () => {
	assert.equal(pickMessage(["only"], "only", () => 0.5), "only");
});

test("pickMessage avoids the previous message", () => {
	const pool = ["a", "b", "c"];
	assert.equal(pickMessage(pool, "a", () => 0), "b");
	assert.equal(pickMessage(pool, "b", () => 0), "a");
});

test("pickMessage clamps random() returning one", () => {
	assert.equal(pickMessage(["a", "b", "c"], undefined, () => 1), "c");
});

test("configPath follows PI_CODING_AGENT_DIR", (t) => {
	const previous = process.env.PI_CODING_AGENT_DIR;
	process.env.PI_CODING_AGENT_DIR = path.join("/tmp", "whimsical-agent-dir");
	t.after(() => {
		if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
		else process.env.PI_CODING_AGENT_DIR = previous;
	});
	assert.equal(configPath(), path.join("/tmp", "whimsical-agent-dir", CONFIG_FILE));
});
