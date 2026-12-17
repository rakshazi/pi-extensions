import { test } from "node:test";
import assert from "node:assert/strict";
import { ADDED, addedFacts } from "../core/added.ts";
import { CLOCK, clockFacts, workFacts } from "../core/clock.ts";
import { OUTPUT, outputFacts } from "../core/output.ts";
import { PATH_FACTS, pathFacts } from "../core/paths.ts";
import { AGENT, PROMPT, agentFacts, promptFacts } from "../core/text.ts";
import { CASES as ADDED_CASES } from "./cases/added.ts";
import { CASES as CLOCK_CASES } from "./cases/clock.ts";
import { CASES as OUTPUT_CASES } from "./cases/output.ts";
import { CASES as PATH_CASES } from "./cases/paths.ts";
import { AGENT_CASES, PROMPT_CASES } from "./cases/text.ts";

function table<I>(name: string, facts: string[], cases: Record<string, { hit: I[]; miss: I[] }>, run: (i: I) => string[]): void {
	test(`${name}: every fact has a case, and every case a fact`, () => {
		assert.deepEqual(Object.keys(cases).sort(), [...facts].sort());
	});
	for (const [fact, { hit, miss }] of Object.entries(cases)) {
		test(`${name} ${fact}: hits and near misses`, () => {
			assert.ok(hit.length > 0 && miss.length > 0, "a regex with no miss case is unproven");
			for (const i of hit) assert.ok(run(i).includes(fact), `hit: ${JSON.stringify(i)}`);
			for (const i of miss) assert.ok(!run(i).includes(fact), `miss: ${JSON.stringify(i)}`);
		});
	}
}

table("output", OUTPUT.map(([f]) => f), OUTPUT_CASES, (i) => (typeof i === "string" ? outputFacts(i, true) : outputFacts(...i)));
table("paths", [...PATH_FACTS], PATH_CASES, (i) => (typeof i === "string" ? pathFacts(i, "edit") : pathFacts(...i)));
table("added", ADDED.map(([f]) => f), ADDED_CASES, addedFacts);
table("clock", CLOCK.map(([f]) => f), CLOCK_CASES, (d) => [...clockFacts(d), ...workFacts(d)]);
table("prompt", [...PROMPT.map(([f]) => f), "prompt.slash", "prompt.skill"], PROMPT_CASES, promptFacts);
table("agent", AGENT.map(([f]) => f), AGENT_CASES, (i) => (typeof i === "string" ? agentFacts(i, "stop") : agentFacts(...i)));

test("work facts stay out of the prompt clock, and clock facts out of work", () => {
	const sat3am = new Date(2026, 11, 19, 3, 0);
	assert.deepEqual(workFacts(sat3am).sort(), ["work.night", "work.weekend"]);
	assert.ok(!clockFacts(sat3am).some((f) => f.startsWith("work.")));
});

test("slash prompts earn only the slash facts; blank agent text earns nothing", () => {
	assert.deepEqual(promptFacts("/fix it!!! lol"), ["prompt.slash"]);
	assert.deepEqual(agentFacts("  \n", "stop"), []);
});
