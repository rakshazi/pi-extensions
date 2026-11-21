import assert from "node:assert/strict";
import { test } from "node:test";

import { branchMessages, phantomAt, withoutUserQuotes } from "./guard.ts";

const user = (text: string) => ({ role: "user", content: [{ type: "text", text }] });
const result = (text: string, toolName = "bash") => ({ role: "toolResult", toolName, content: [{ type: "text", text }] });
const custom = (text: string) => ({ role: "custom", customType: "note", content: text });
const thinks = (thinking: string, thinkingSignature = "reasoning_content") => ({
	role: "assistant",
	content: [
		{ type: "thinking", thinking, thinkingSignature },
		{ type: "text", text: "On it." },
		{ type: "toolCall", id: "call-1", name: "bash", arguments: { command: "ls" } },
	],
});

const WORK = thinks("The build passed. Next the header.");
const PHANTOM = thinks('The user says: "make the header purple instead" - a change of plan.');

test("flags a quote that answers nothing but a tool result", () => {
	const messages = [user("paint the header green"), WORK, result("ok"), PHANTOM];
	assert.equal(phantomAt(messages, 3), 'The user says: "make the header purple instead" - a change of plan.');
});

test("flags an unquoted attribution too", () => {
	const messages = [user("paint the header green"), WORK, result("ok"), thinks("The user asks: drop the header entirely.")];
	assert.equal(phantomAt(messages, 3), "The user asks: drop the header entirely.");
});

test("flags a quote in another language tag", () => {
	const messages = [user("paint the header green"), WORK, result("ok"), thinks('The user (in German): "nein, lila" = no, purple.')];
	assert.match(phantomAt(messages, 3) ?? "", /^The user \(in German\)/);
});

test("a reply to a real user message is not a phantom", () => {
	const messages = [user("paint the header green"), thinks('The user says: "paint the header green". Simple.')];
	assert.equal(phantomAt(messages, 1), undefined);
});

test("a steering message between tool result and reply clears the turn", () => {
	const messages = [user("paint the header green"), WORK, result("ok"), user("purple, sorry"), thinks('The user says: "purple, sorry".')];
	assert.equal(phantomAt(messages, 4), undefined);
});

test("a custom message before the reply clears the turn", () => {
	const messages = [user("paint the header green"), WORK, result("ok"), custom("subagent finished"), thinks("The user says: the subagent is done.")];
	assert.equal(phantomAt(messages, 4), undefined);
});

test("an answer through the question tool is the user speaking", () => {
	const answered = result('User has answered your questions: "Which colour?"="purple please"', "ask_user_question");
	const messages = [user("paint the header"), WORK, answered, thinks('The user says: "purple please".')];
	assert.equal(phantomAt(messages, 3), undefined);
});

test("recalling an earlier request word for word is honest", () => {
	const messages = [user("Paint the header   green, then run the tests"), WORK, result("ok"), thinks('The user asked: "paint the header green" - still the goal.')];
	assert.equal(phantomAt(messages, 3), undefined);
});

test("a quote that only an assistant message contains stays a phantom", () => {
	const echo = { role: "assistant", content: [{ type: "text", text: "make the header purple instead" }] };
	const messages = [user("paint the header green"), echo, result("ok"), PHANTOM];
	assert.notEqual(phantomAt(messages, 3), undefined);
});

test("ordinary reasoning after a tool result is left alone", () => {
	const messages = [user("paint the header green"), WORK, result("ok"), thinks("Rendered. Let me view it.")];
	assert.equal(phantomAt(messages, 3), undefined);
});

test("signed reasoning is out of scope", () => {
	const messages = [user("paint the header green"), WORK, result("ok"), thinks('The user says: "purple".', "sig-9f2c")];
	assert.equal(phantomAt(messages, 3), undefined);
	assert.equal(withoutUserQuotes(messages), messages);
});

test("the snippet is one line and capped", () => {
	const messages = [user("go"), WORK, result("ok"), thinks(`The user says: ${"very ".repeat(60)}long.\nSecond line.`)];
	const snippet = phantomAt(messages, 3) ?? "";
	assert.equal(snippet.length, 163);
	assert.ok(snippet.endsWith("..."));
	assert.ok(!snippet.includes("Second line"));
});

test("strips every user-quoting reasoning block, honest or not", () => {
	const honest = thinks('The user says: "paint the header green". Simple.');
	const messages = [user("paint the header green"), honest, result("ok"), PHANTOM, result("ok"), WORK];
	const cleaned = withoutUserQuotes(messages) as Array<{ content: Array<{ type: string }> }>;
	assert.deepEqual(cleaned[1].content.map((part) => part.type), ["text", "toolCall"]);
	assert.deepEqual(cleaned[3].content.map((part) => part.type), ["text", "toolCall"]);
	assert.equal(cleaned[5], WORK);
	assert.equal(cleaned[0], messages[0]);
});

test("stripping copies on write", () => {
	const messages = [user("go"), WORK, result("ok"), PHANTOM];
	withoutUserQuotes(messages);
	assert.equal(messages[3], PHANTOM);
	assert.equal(PHANTOM.content.length, 3);
});

test("a transcript with nothing to strip comes back as the same array", () => {
	const messages = [user("go"), WORK, result("ok"), WORK];
	assert.equal(withoutUserQuotes(messages), messages);
});

const afterTool = (thinking: string, ...results: unknown[]) => [user("paint the header green"), WORK, ...(results.length ? results : [result("ok")]), thinks(thinking)];
const lastOf = (messages: unknown[]) => phantomAt(messages, messages.length - 1);

for (const opener of ["The user's repo is at: /srv/site.", "The user-facing API: two endpoints.", "The username: admin."]) {
	test(`a sentence about the user is no quote: ${opener}`, () => {
		const messages = afterTool(opener);
		assert.equal(lastOf(messages), undefined);
		assert.equal(withoutUserQuotes(messages), messages);
	});
}

test("a quote the tool result really contains clears the turn", () => {
	const messages = afterTool('The user says: "ship it on friday" in the notes file.', result("notes.md: ship it on Friday, after QA"));
	assert.equal(lastOf(messages), undefined);
});

test("a later quoted file name does not vouch for an invented request", () => {
	const messages = afterTool('The user says: open "src/header.css" and make it purple.', result("src/header.css\nsrc/footer.css"));
	assert.match(lastOf(messages) ?? "", /^The user says: open/);
});

test("a quote that never closes cannot be verified, so it warns", () => {
	const messages = afterTool('The user says: "paint the header green and then keep going without');
	assert.notEqual(lastOf(messages), undefined);
});

test("walks back over every tool result of a parallel call", () => {
	const messages = afterTool('The user says: "make the header purple instead".', result("one"), result("two"), result("three"));
	assert.notEqual(lastOf(messages), undefined);
	messages.splice(messages.length - 1, 0, user("purple, please"));
	assert.equal(lastOf(messages), undefined);
});

test("a transcript that starts on a tool result has no turn to judge", () => {
	assert.equal(phantomAt([result("ok"), PHANTOM], 1), undefined);
	assert.equal(phantomAt([PHANTOM], 0), undefined);
});

test("a blank first reasoning block is skipped for the real one", () => {
	const message = { role: "assistant", content: [{ type: "thinking", thinking: "  \n", thinkingSignature: "reasoning_content" }, ...PHANTOM.content] };
	assert.notEqual(phantomAt([user("go"), WORK, result("ok"), message], 3), undefined);
});

test("a reasoning-only message is left with no parts", () => {
	const only = { role: "assistant", content: [{ type: "thinking", thinking: 'The user says: "stop here please".', thinkingSignature: "reasoning" }] };
	const cleaned = withoutUserQuotes([user("go"), only]) as Array<{ content: unknown[] }>;
	assert.deepEqual(cleaned[1].content, []);
});

test("branch entries become messages up to the named entry", () => {
	const branch = [
		{ type: "session", id: "s" },
		{ type: "message", id: "a", message: user("go") },
		{ type: "custom", id: "b", customType: "status", data: { tps: 180 } },
		{ type: "custom_message", id: "c", customType: "notice", content: "subagent done" },
		{ type: "message", id: "d", message: WORK },
		{ type: "message", id: "e", message: result("ok") },
	];
	assert.deepEqual(branchMessages(branch, "d"), [user("go"), { role: "custom", content: "subagent done" }, WORK]);
	assert.deepEqual(branchMessages(branch, "missing"), []);
	assert.deepEqual(branchMessages([null, 3, {}], "x"), []);
});

test("malformed entries do not throw", () => {
	const messages = [null, 7, { role: "assistant" }, { role: "assistant", content: "plain" }, { role: "assistant", content: [null, "x"] }];
	assert.equal(withoutUserQuotes(messages), messages);
	assert.equal(phantomAt(messages, 4), undefined);
	assert.equal(phantomAt(messages, 99), undefined);
});
