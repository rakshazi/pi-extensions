import { test } from "node:test";
import assert from "node:assert/strict";
import { COMMANDS, commandFacts } from "../core/commands.ts";
import { CASES } from "./cases/commands.ts";

const fired = (c: string) => {
	const r = commandFacts(c);
	return [...r.facts, ...r.sins];
};

test("every command fact has a case, and every case a fact", () => {
	assert.deepEqual(Object.keys(CASES).sort(), COMMANDS.map(([f]) => f).sort());
});

for (const [fact, { hit, miss }] of Object.entries(CASES)) {
	test(`${fact}: hits and near misses`, () => {
		assert.ok(hit.length > 0 && miss.length > 0, "a regex with no miss case is unproven");
		for (const c of hit) assert.ok(fired(c).includes(fact), `hit: ${c}`);
		for (const c of miss) assert.ok(!fired(c).includes(fact), `miss: ${c}`);
	});
}

test("starred rows come back as sins and only there", () => {
	const r = commandFacts("sudo rm -rf / && git status");
	assert.deepEqual(r.sins.sort(), ["cmd.sudo", "rm.rf"]);
	assert.ok(r.facts.includes("git.status") && r.facts.includes("cmd.rm"));
	assert.ok(!r.facts.includes("rm.rf"));
});
