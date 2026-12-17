import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { QUEUED_HOLD_MS, createQueue } from "../ui/queue.ts";

function rig(t: TestContext) {
	t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
	const shown: Array<string | undefined> = [];
	const q = createQueue<string>({ hold: (s) => (s.startsWith("long") ? 9000 : 5000), show: (s) => void shown.push(s) });
	return { q, shown };
}

test("one item shows, then clears after its hold and no sooner", (t) => {
	const { q, shown } = rig(t);
	q.push("a");
	assert.deepEqual(shown, ["a"]);
	t.mock.timers.tick(4999);
	assert.deepEqual(shown, ["a"]);
	t.mock.timers.tick(1);
	assert.deepEqual(shown, ["a", undefined]);
});

test("a second push cuts the first to the queued hold, then the second runs its full hold", (t) => {
	const { q, shown } = rig(t);
	q.push("long-a");
	t.mock.timers.tick(1000);
	q.push("b");
	t.mock.timers.tick(QUEUED_HOLD_MS - 1001);
	assert.deepEqual(shown, ["long-a"]);
	t.mock.timers.tick(1);
	assert.deepEqual(shown, ["long-a", "b"]);
	t.mock.timers.tick(4999);
	assert.deepEqual(shown, ["long-a", "b"]);
	t.mock.timers.tick(1);
	assert.deepEqual(shown, ["long-a", "b", undefined]);
});

test("a push after the queued hold already passed advances at once", (t) => {
	const { q, shown } = rig(t);
	q.push("long-a");
	t.mock.timers.tick(QUEUED_HOLD_MS + 500);
	q.push("b");
	t.mock.timers.tick(0);
	assert.deepEqual(shown, ["long-a", "b"]);
});

test("stop mid-hold produces no further show", (t) => {
	const { q, shown } = rig(t);
	q.push("a");
	q.push("b");
	t.mock.timers.tick(1000);
	q.stop();
	t.mock.timers.tick(60_000);
	assert.deepEqual(shown, ["a"]);
	q.push("c");
	t.mock.timers.tick(5000);
	assert.deepEqual(shown, ["a", "c", undefined], "a stopped queue drops what was waiting");
});
