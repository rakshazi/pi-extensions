import assert from "node:assert/strict";
import { test } from "node:test";

import { countMarkers, isSubagent, longSleep, MARKER } from "./guard.ts";

const mustPass = [
	"sleep 0.2",
	"sleep 30",
	"sleep 30s",
	"sleep 0.5m",
	"sleep 29.9",
	"sleep 5 && make test",
	"for i in $(seq 1 20); do curl -sf localhost:8080/health && break; sleep 2; done",
	"rg -n sleep src/",
	"grep -rn 'sleep' docs/",
	"echo slept 60",
	"sleep",
	"ls -la",
];

const mustBlock: Array<[string, number]> = [
	["sleep 31", 31],
	["sleep 45", 45],
	["sleep 31s", 31],
	["sleep 30.5", 30.5],
	["sleep 1m", 60],
	["sleep 1m30s", 90],
	["sleep 2h", 7200],
	["sleep 20 15", 35],
	["make build && sleep 60 && make check", 60],
	["sleep 30 && sleep 31", 31],
	["timeout 120 sleep 40", 40],
	["echo 'sleep 60' > /tmp/x", 60],
];

for (const command of mustPass) {
	test(`passes: ${command}`, () => {
		assert.equal(longSleep(command), undefined);
	});
}

for (const [command, seconds] of mustBlock) {
	test(`blocks: ${command}`, () => {
		assert.equal(longSleep(command)?.seconds, seconds);
	});
}

test("the 30 second line is the boundary", () => {
	assert.equal(longSleep("sleep 30"), undefined);
	assert.equal(longSleep("sleep 31")?.seconds, 31);
});

test("the snippet points at the offending sleep", () => {
	assert.deepEqual(longSleep("make build && sleep 1m 30s && make check"), { seconds: 90, snippet: "sleep 1m 30s" });
	assert.equal(longSleep("sleep 45")?.snippet, "sleep 45");
});

test("the limit is a parameter", () => {
	assert.equal(longSleep("sleep 10", 5)?.seconds, 10);
	assert.equal(longSleep("sleep 10", 10), undefined);
});

test("isSubagent", () => {
	assert.equal(isSubagent({ parentSession: "/tmp/parent.jsonl" }, "/tmp/child.jsonl"), true);
	assert.equal(isSubagent({ parentSession: "/tmp/parent.jsonl" }, undefined), true);
	assert.equal(isSubagent({}, ""), true);
	assert.equal(isSubagent(null, undefined), true);
	assert.equal(isSubagent({}, "/tmp/main.jsonl"), false);
	assert.equal(isSubagent(null, "/tmp/main.jsonl"), false);
});

test("countMarkers reads assistant text and needs a reason", () => {
	const text = (role: string, body: string) => ({ role, content: [{ type: "text", text: body }] });
	const marker = "i deliberately park my own turn for over 30 seconds because: the deploy takes four minutes";
	assert.equal(countMarkers([text("assistant", marker)]), 1);
	assert.equal(countMarkers([text("assistant", "i deliberately park my own turn for over 30 seconds because:")]), 0);
	assert.equal(countMarkers([text("user", marker)]), 0);
	assert.equal(countMarkers([{ role: "assistant", content: marker }]), 0);
	assert.equal(countMarkers([marker, null, 42]), 0);
});

test("the marker the model is told to post is the marker counted", () => {
	assert.equal(MARKER.test("i deliberately park my own turn for over 30 seconds because: waiting on the image build"), true);
});
