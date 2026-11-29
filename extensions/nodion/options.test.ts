import assert from "node:assert/strict";
import { test } from "node:test";

import { resolveOptions } from "./options.ts";

const ALL_MODELS = { options: { codingPlanOnly: false } };

test("absent settings and sections mean every model", () => {
	for (const settings of [undefined, null, "nope", [], {}, { nodion: {} }, { nodion: { other: true } }]) {
		assert.deepEqual(resolveOptions(settings), ALL_MODELS);
	}
});

test("coding_plan_only switches the filter", () => {
	assert.deepEqual(resolveOptions({ nodion: { coding_plan_only: true } }), { options: { codingPlanOnly: true } });
	assert.deepEqual(resolveOptions({ nodion: { coding_plan_only: false } }), ALL_MODELS);
	assert.deepEqual(resolveOptions({ nodion: { coding_plan_only: true, extra: 1 } }), {
		options: { codingPlanOnly: true },
	});
});

test("a broken section keeps every model and names the problem", () => {
	const sectionWarning = 'settings.json: "nodion" must be an object; showing all Nodion models.';
	for (const nodion of [[], "yes", null, 3]) {
		assert.deepEqual(resolveOptions({ nodion }), { ...ALL_MODELS, warning: sectionWarning });
	}
	assert.deepEqual(resolveOptions({ nodion: { coding_plan_only: "yes" } }), {
		...ALL_MODELS,
		warning: 'settings.json: "nodion.coding_plan_only" must be a boolean; showing all Nodion models.',
	});
});
