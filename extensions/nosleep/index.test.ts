import assert from "node:assert/strict";
import { test } from "node:test";

import nosleep from "./index.ts";

type Handler = (event: unknown, ctx: unknown) => unknown;
type Session = { header: { parentSession?: string } | null; file: string | undefined };
type Verdict = { block?: boolean; reason?: string } | undefined;

const MAIN: Session = { header: {}, file: "/sessions/main.jsonl" };

function makeHarness(session: Session = MAIN) {
	const handlers = new Map<string, Handler[]>();
	const pi = {
		on(event: string, handler: Handler) {
			handlers.set(event, [...(handlers.get(event) ?? []), handler]);
			return () => {};
		},
	};
	const ctx = {
		ui: { notify: () => {} },
		sessionManager: { getHeader: () => session.header, getSessionFile: () => session.file },
	};
	nosleep(pi as never);

	return async (event: string, payload: unknown): Promise<Verdict> => {
		let result: Verdict;
		for (const handler of handlers.get(event) ?? []) {
			const value = (await handler(payload, ctx)) as Verdict;
			if (value !== undefined) result = value;
		}
		return result;
	};
}

const bash = (command: string) => ({ type: "tool_call", toolName: "bash", toolCallId: "call-1", input: { command } });

const TRANSCRIPT = {
	type: "context",
	messages: [
		{
			role: "assistant",
			content: [{ type: "text", text: "i deliberately park my own turn for over 30 seconds because: the image build takes four minutes" }],
		},
	],
};

test("blocks a long sleep in the main session", async () => {
	const fire = makeHarness();
	const verdict = await fire("tool_call", bash("make build && sleep 60"));
	assert.equal(verdict?.block, true);
	assert.match(verdict?.reason ?? "", /"sleep 60" waits 60s, past the 30s cap/);
	assert.match(verdict?.reason ?? "", /end your turn instead/);
});

test("lets a sleep at the cap through", async () => {
	assert.equal(await makeHarness()("tool_call", bash("sleep 30")), undefined);
});

test("leaves a subagent session alone", async () => {
	const stamped = makeHarness({ header: { parentSession: "/sessions/parent.jsonl" }, file: "/sessions/child.jsonl" });
	assert.equal(await stamped("tool_call", bash("sleep 600")), undefined);
	assert.equal(await stamped("tool_call", bash("sleep 601")), undefined);
});

test("leaves an in-memory session alone", async () => {
	const nested = makeHarness({ header: null, file: undefined });
	assert.equal(await nested("tool_call", bash("sleep 600")), undefined);
});

test("the marker buys exactly one call", async () => {
	const fire = makeHarness();
	await fire("context", { type: "context", messages: [] });
	await fire("context", TRANSCRIPT);
	assert.equal(await fire("tool_call", bash("sleep 60")), undefined);
	assert.equal((await fire("tool_call", bash("sleep 60")))?.block, true);
});

test("a marker from before this session is inert", async () => {
	const fire = makeHarness();
	await fire("context", TRANSCRIPT);
	assert.equal((await fire("tool_call", bash("sleep 60")))?.block, true);
});

test("other tools are not watched", async () => {
	const fire = makeHarness();
	const edit = { type: "tool_call", toolName: "edit", toolCallId: "c2", input: { path: "a.ts", edits: [] } };
	assert.equal(await fire("tool_call", edit), undefined);
});

test("a bash call without a command string is ignored", async () => {
	const fire = makeHarness();
	assert.equal(await fire("tool_call", { type: "tool_call", toolName: "bash", toolCallId: "c3", input: {} }), undefined);
});
