import assert from "node:assert/strict";
import { test } from "node:test";

import { ENTRY, type Mark, stamp } from "./date.ts";
import today from "./index.ts";

type Handler = (event: unknown, ctx: unknown) => unknown;
type Started = { systemPrompt: string; message?: { content: string } };
type Patched = { content: { text: string }[] } | undefined;
type Entry = { type: string; customType?: string; data?: Mark };

/** One extension instance over a session branch; pass the branch back in to model a resume. */
function makeHarness(branch: Entry[], now: { value: Date }) {
	const handlers = new Map<string, Handler>();
	const pi = {
		on: (event: string, handler: Handler) => void handlers.set(event, handler),
		appendEntry: (customType: string, data: Mark) => void branch.push({ type: "custom", customType, data }),
	};
	today(pi as never, () => now.value);
	const ctx = { sessionManager: { getBranch: () => branch } };
	return {
		start: () => handlers.get("before_agent_start")?.({ systemPrompt: "BASE" }, ctx) as Started,
		tool: () => handlers.get("tool_result")?.({ content: [{ type: "text", text: "ok" }] }, ctx) as Patched,
	};
}

const marks = (branch: Entry[]) => branch.filter((entry) => entry.customType === ENTRY).map((entry) => entry.data);
const day = (iso: string) => new Date(`${iso}T12:00:00`);

test("stamp uses the local calendar date and names the weekday", () => {
	assert.equal(stamp(new Date(2026, 2, 9, 23, 59)), "2026-03-09, Monday");
});

test("a new session puts the date in the system prompt and announces nothing", () => {
	const branch: Entry[] = [];
	const result = makeHarness(branch, { value: day("2026-03-09") }).start();
	assert.match(result.systemPrompt, /^BASE\n\n<date>\nCurrent date: 2026-03-09, Monday\./);
	assert.equal(result.message, undefined);
	assert.deepEqual(marks(branch), [{ date: "2026-03-09, Monday", anchor: true }]);
});

test("a second run on the same day writes nothing and keeps the prompt byte-identical", () => {
	const branch: Entry[] = [];
	const h = makeHarness(branch, { value: day("2026-03-09") });
	const first = h.start().systemPrompt;
	assert.equal(h.start().systemPrompt, first);
	assert.equal(h.tool(), undefined);
	assert.equal(marks(branch).length, 1);
});

test("a session resumed on a later day keeps the old prompt and announces the new date once", () => {
	const branch: Entry[] = [];
	const first = makeHarness(branch, { value: day("2026-03-09") }).start().systemPrompt;
	const resumed = makeHarness(branch, { value: day("2026-03-11") });
	const result = resumed.start();
	assert.equal(result.systemPrompt, first);
	assert.match(result.message?.content ?? "", /today is 2026-03-11, Wednesday\./);
	assert.equal(resumed.start().message, undefined);
	assert.equal(resumed.tool(), undefined);
});

test("a run that crosses midnight gets the note on its next tool result, once", () => {
	const branch: Entry[] = [];
	const now = { value: day("2026-03-09") };
	const h = makeHarness(branch, now);
	h.start();
	now.value = day("2026-03-10");
	const result = h.tool();
	assert.equal(result?.content.length, 2);
	assert.match(result?.content[1].text ?? "", /today is 2026-03-10, Tuesday\./);
	assert.equal(h.tool(), undefined);
	assert.equal(h.start().message, undefined);
});

test("after a compaction the next run moves the prompt to the current date", () => {
	const branch: Entry[] = [];
	const now = { value: day("2026-03-09") };
	const h = makeHarness(branch, now);
	h.start();
	now.value = day("2026-03-10");
	h.start();
	branch.push({ type: "compaction" });
	const result = h.start();
	assert.match(result.systemPrompt, /Current date: 2026-03-10, Tuesday\./);
	assert.equal(result.message, undefined);
});

test("a compaction on the same day leaves the prompt alone", () => {
	const branch: Entry[] = [];
	const h = makeHarness(branch, { value: day("2026-03-09") });
	const first = h.start().systemPrompt;
	branch.push({ type: "compaction" });
	assert.equal(h.start().systemPrompt, first);
	assert.equal(marks(branch).length, 1);
});
