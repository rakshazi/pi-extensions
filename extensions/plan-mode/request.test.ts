import assert from "node:assert/strict";
import { test } from "node:test";

import { answerText, decisionLines, requestBlock, withDecisions, withRequest } from "./request.ts";

const HEAD = "Decided before planning and shown to the user. Each line is marked KEPT, or CHANGED with the reason:";

test("decisionLines reads the bullets under Deciding myself and stops at Questions", () => {
	const reply = "Keep: nothing found\n**Deciding myself:**\n- exact match\n- no README change\n\nQuestions:\n1. Which? a) x  b) y";
	assert.deepEqual(decisionLines(reply), ["exact match", "no README change"]);
	assert.equal(decisionLines("Understanding:\n- a means b"), undefined);
	assert.deepEqual(decisionLines("Deciding myself: nothing\n\nQuestions: none."), []);
});

test("decisionLines joins an indented line onto the bullet above it", () => {
	const reply = "Deciding myself:\n- exact match,\n  case kept\n  - also for ids\n- no README change\nQuestions: none.";
	assert.deepEqual(decisionLines(reply), ["exact match, case kept - also for ids", "no README change"]);
});

test("withDecisions matches a decision against the text after the marker", () => {
	const plan = `## Assumptions\n\n${HEAD}\n\n- CHANGED: no README change, because exact match needs a row\n`;
	const out = withDecisions(plan, ["exact match", "no README change"]);
	assert.equal(out.split("\n").filter((line) => line.startsWith("- UNMARKED: ")).join(), "- UNMARKED: exact match");
});

test("withDecisions replaces None. with the unmarked decisions", () => {
	const out = withDecisions("## Review\n\nok\n\n## Assumptions\n\nNone.\n", ["exact match", "no README change"]);
	assert.equal(out, `## Review\n\nok\n\n## Assumptions\n\n${HEAD}\n\n- UNMARKED: exact match\n- UNMARKED: no README change\n`);
	assert.equal(withDecisions(out, ["exact match", "no README change"]), out);
});

test("withDecisions brings back a decision whose marker was dropped", () => {
	const plan = `## Assumptions\n\n${HEAD}\n\n- exact match\n- CHANGED by the user: no README change, the user wants the row\n`;
	const out = withDecisions(plan, ["exact match", "no README change"]);
	assert.equal(out.split("\n").filter((line) => line.startsWith("- UNMARKED: ")).join(), "- UNMARKED: exact match");
});

test("withDecisions brings back a deleted decision and keeps the marked ones", () => {
	const plan = `## Assumptions\n\n${HEAD}\n\n- KEPT: exact match\n\nDefault port is 8080.\n`;
	const out = withDecisions(plan, ["exact match", "no README change"]);
	assert.equal(out, `## Assumptions\n\n${HEAD}\n\n- UNMARKED: no README change\n\n- KEPT: exact match\n\nDefault port is 8080.\n`);
});

const PLAN = "# demo\n\n## Context\n\n<!-- comment -->\n\n## Verified facts\n\nNone.\n";

test("requestBlock quotes every line of the request", () => {
	assert.equal(requestBlock("add a flag\n\n## not a heading", []), "Request, in the user's words:\n\n> add a flag\n>\n> ## not a heading");
});

test("requestBlock adds the answers, one quote each", () => {
	const block = requestBlock("add a flag", ["the short one", " ", "go"]);
	assert.equal(block, "Request, in the user's words:\n\n> add a flag\n\nThe user's answers and later messages:\n\n> the short one\n>\n> go");
});

test("requestBlock is empty without a request", () => {
	assert.equal(requestBlock(undefined, ["go"]), "");
});

test("answerText drops the ask tool's envelope", () => {
	const raw = 'User has answered your questions: "Which?"="A". You can now continue with the user\'s answers in mind.';
	assert.equal(answerText(raw), '"Which?"="A".');
});

test("answerText is empty for a declined questionnaire", () => {
	assert.equal(answerText("User declined to answer questions"), "");
});

test("withRequest puts the block first under Context and keeps the rest", () => {
	const block = requestBlock("add a flag", []);
	const out = withRequest(PLAN, block);
	assert.equal(out, `# demo\n\n## Context\n\n${block}\n\n<!-- comment -->\n\n## Verified facts\n\nNone.\n`);
	assert.equal(withRequest(out, block), out);
});

test("withRequest replaces a retyped request and grows with new answers", () => {
	const first = withRequest(PLAN, requestBlock("add a flag", []));
	const edited = first.replace("> add a flag", "> add two flags").replace("<!-- comment -->", "Goal: a flag.");
	const block = requestBlock("add a flag", ["go"]);
	const out = withRequest(edited, block);
	assert.equal(out, `# demo\n\n## Context\n\n${block}\n\nGoal: a flag.\n\n## Verified facts\n\nNone.\n`);
});

test("withRequest leaves a plan without Context alone", () => {
	assert.equal(withRequest("# demo\n", requestBlock("x", [])), "# demo\n");
});
