import assert from "node:assert/strict";
import { test } from "node:test";

import phantomUser from "./index.ts";

type Handler = (event: unknown, ctx: unknown) => unknown;

function makeHarness(branch: unknown[] = []) {
	const handlers = new Map<string, Handler[]>();
	const warnings: string[] = [];
	const pi = {
		on(event: string, handler: Handler) {
			handlers.set(event, [...(handlers.get(event) ?? []), handler]);
			return () => {};
		},
	};
	const ctx = { ui: { notify: (text: string) => void warnings.push(text) }, sessionManager: { getBranch: () => branch } };
	phantomUser(pi as never);

	const fire = async (event: string, payload: unknown, context: unknown = ctx): Promise<any> => {
		let value: unknown;
		for (const handler of handlers.get(event) ?? []) {
			const returned = await handler(payload, context);
			if (returned !== undefined) value = returned;
		}
		return value;
	};
	return { fire, warnings };
}

const user = (text: string) => ({ role: "user", content: [{ type: "text", text }] });
const result = (text: string) => ({ role: "toolResult", toolName: "bash", content: [{ type: "text", text }] });
const thinks = (thinking: string) => ({
	role: "assistant",
	content: [
		{ type: "thinking", thinking, thinkingSignature: "reasoning_content" },
		{ type: "toolCall", id: "call-1", name: "bash", arguments: { command: "ls" } },
	],
});

const WORK = thinks("The build passed. Next the header.");
const PHANTOM = thinks('The user says: "make the header purple instead".');

// A branch the way Pi stores it: message entries with ids, and a status entry between them.
const branchOf = (...messages: unknown[]) =>
	messages.flatMap((message, i) => [{ type: "message", id: `m${i}`, message }, { type: "custom", id: `c${i}`, customType: "status" }]);
const turnEnd = (messageEntryId: string) => ({ type: "turn_end", turnIndex: 1, messageEntryId, toolResults: [] });

test("a clean transcript passes through untouched", async () => {
	const { fire } = makeHarness();
	assert.equal(await fire("context", { type: "context", messages: [user("go"), WORK, result("ok")] }), undefined);
});

test("user-quoting reasoning is left out of the request", async () => {
	const { fire } = makeHarness();
	const messages = [user("go"), WORK, result("ok"), PHANTOM, result("ok")];
	const out = await fire("context", { type: "context", messages });
	assert.deepEqual(out.messages[3].content.map((part: { type: string }) => part.type), ["toolCall"]);
	assert.equal(out.messages[1], WORK);
	assert.equal(messages[3], PHANTOM);
});

test("warns when the reply to a tool result quotes a user message", async () => {
	const { fire, warnings } = makeHarness(branchOf(user("go"), WORK, result("ok"), PHANTOM));
	await fire("turn_end", turnEnd("m3"));
	assert.equal(warnings.length, 1);
	assert.match(warnings[0], /answered a user message nobody sent/);
	assert.match(warnings[0], /make the header purple instead/);
});

test("judges the turn that ended, whatever came after it on the branch", async () => {
	const { fire, warnings } = makeHarness(branchOf(user("go"), WORK, result("ok"), WORK, result("ok"), PHANTOM));
	await fire("turn_end", turnEnd("m3"));
	assert.deepEqual(warnings, []);
});

test("stays quiet when the reply follows a real user message", async () => {
	const { fire, warnings } = makeHarness(branchOf(user("go"), WORK, result("ok"), user("make the header purple instead"), PHANTOM));
	await fire("turn_end", turnEnd("m4"));
	assert.deepEqual(warnings, []);
});

test("stays quiet when an extension's message precedes the reply", async () => {
	const branch = [...branchOf(user("go"), WORK, result("ok")), { type: "custom_message", id: "n1", customType: "notice", content: "subagent done" }, { type: "message", id: "last", message: PHANTOM }];
	const { fire, warnings } = makeHarness(branch);
	await fire("turn_end", turnEnd("last"));
	assert.deepEqual(warnings, []);
});

test("stays quiet on ordinary reasoning", async () => {
	const { fire, warnings } = makeHarness(branchOf(user("go"), WORK, result("ok"), WORK));
	await fire("turn_end", turnEnd("m3"));
	assert.deepEqual(warnings, []);
});

test("an entry id that is not on the branch warns about nothing", async () => {
	const { fire, warnings } = makeHarness(branchOf(user("go"), WORK, result("ok"), PHANTOM));
	await fire("turn_end", turnEnd("gone"));
	assert.deepEqual(warnings, []);
});

test("a context event without a message list fails open", async () => {
	const { fire } = makeHarness();
	assert.equal(await fire("context", { type: "context", messages: "nope" }), undefined);
	assert.equal(await fire("context", { type: "context" }), undefined);
});

test("a broken session manager does not break the turn", async () => {
	const { fire, warnings } = makeHarness();
	await fire("turn_end", turnEnd("m3"), { ui: { notify: () => {} }, sessionManager: { getBranch: () => { throw new Error("no branch"); } } });
	assert.deepEqual(warnings, []);
});
