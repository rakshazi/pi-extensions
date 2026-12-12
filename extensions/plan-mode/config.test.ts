import assert from "node:assert/strict";
import { test } from "node:test";

import { DEFAULT_IMPLEMENTATION_REVIEWERS, DEFAULT_PLAN_REVIEWERS, resolvePlanConfig } from "./config.ts";

const DEFAULTS = {
	reviewers: ["plan-reviewer"],
	implementationReviewers: [
		{ name: "reviewer", description: "Always. Any change that touches code." },
		{
			name: "security-reviewer",
			description: "Add when the plan touches network boundaries, money, sign-in, untrusted input or identity.",
		},
	],
};

function throws(settings: unknown, message: string): void {
	assert.throws(() => resolvePlanConfig(settings), { message });
}

test("defaults", () => {
	assert.deepEqual(resolvePlanConfig({}), DEFAULTS);
	assert.deepEqual(resolvePlanConfig(undefined), DEFAULTS);
	assert.deepEqual(resolvePlanConfig("not settings"), DEFAULTS);
	assert.deepEqual(resolvePlanConfig({ plan: undefined }), DEFAULTS);
	const first = resolvePlanConfig({});
	first.reviewers.push("other");
	first.implementationReviewers[0].name = "other";
	assert.deepEqual(DEFAULT_PLAN_REVIEWERS, ["plan-reviewer"]);
	assert.equal(DEFAULT_IMPLEMENTATION_REVIEWERS[0].name, "reviewer");
	assert.deepEqual(resolvePlanConfig({}), DEFAULTS);
});

test("reads both lists", () => {
	assert.deepEqual(
		resolvePlanConfig({
			plan: {
				plan_reviewers: [" plan-reviewer ", "plan-reviewer-alt"],
				imp_reviewers: { reviewer: " Always. ", "ui-reviewer": "UI work." },
			},
		}),
		{
			reviewers: ["plan-reviewer", "plan-reviewer-alt"],
			implementationReviewers: [
				{ name: "reviewer", description: "Always." },
				{ name: "ui-reviewer", description: "UI work." },
			],
		},
	);
});

test("empty lists", () => {
	assert.deepEqual(resolvePlanConfig({ plan: { plan_reviewers: [], imp_reviewers: {} } }), {
		reviewers: [],
		implementationReviewers: [],
	});
});

test("throws on bad shapes", () => {
	throws({ plan: [] }, "plan must be an object");
	throws({ plan: "x" }, "plan must be an object");
	throws({ plan: null }, "plan must be an object");
	throws({ plan: { plan_reviewers: "plan-reviewer" } }, "plan.plan_reviewers must be an array of agent names");
	throws({ plan: { plan_reviewers: [1] } }, "plan.plan_reviewers must hold non-empty agent names");
	throws({ plan: { plan_reviewers: [""] } }, "plan.plan_reviewers must hold non-empty agent names");
	throws({ plan: { plan_reviewers: [" "] } }, "plan.plan_reviewers must hold non-empty agent names");
	throws({ plan: { plan_reviewers: ["a", "a"] } }, 'plan.plan_reviewers lists "a" twice');
	throws({ plan: { imp_reviewers: [] } }, "plan.imp_reviewers must be an object of agent name to description");
	throws({ plan: { imp_reviewers: null } }, "plan.imp_reviewers must be an object of agent name to description");
	throws({ plan: { imp_reviewers: { reviewer: "" } } }, 'plan.imp_reviewers."reviewer" must be a non-empty string');
	throws({ plan: { imp_reviewers: { reviewer: 1 } } }, 'plan.imp_reviewers."reviewer" must be a non-empty string');
});

test("ignores unknown keys", () => {
	assert.deepEqual(resolvePlanConfig({ plan: { future: true }, other: 1 }), DEFAULTS);
	assert.deepEqual(
		resolvePlanConfig({ plan: { plan_reviewers: ["x"], future: [] } }).reviewers,
		["x"],
	);
});
