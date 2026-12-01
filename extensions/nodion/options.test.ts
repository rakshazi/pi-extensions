import assert from "node:assert/strict";
import { test } from "node:test";

import { resolveOptions } from "./options.ts";

const ALL_MODELS = { options: { codingPlanOnly: false }, warnings: [] };
const CODING_PLAN_WARNING = 'settings.json: "nodion.coding_plan_only" must be a boolean; showing all Nodion models.';
const PROVIDER_WARNING = 'settings.json: "nodion.provider" must be an object; sending no provider routing.';
const ONLY_WARNING = 'settings.json: "nodion.provider.only" must be an array of provider ids; ignoring it.';
const IGNORE_WARNING = 'settings.json: "nodion.provider.ignore" must be an array of provider ids; ignoring it.';
const SORT_WARNING = 'settings.json: "nodion.provider.sort" must be one of price, latency, throughput, priority; ignoring it.';
const FALLBACKS_WARNING = 'settings.json: "nodion.provider.allow_fallbacks" must be a boolean; ignoring it.';

test("absent settings and sections mean every model", () => {
	for (const settings of [undefined, null, "nope", [], {}, { nodion: {} }, { nodion: { other: true } }]) {
		assert.deepEqual(resolveOptions(settings), ALL_MODELS);
	}
});

test("coding_plan_only switches the filter", () => {
	assert.deepEqual(resolveOptions({ nodion: { coding_plan_only: true } }), {
		options: { codingPlanOnly: true },
		warnings: [],
	});
	assert.deepEqual(resolveOptions({ nodion: { coding_plan_only: false } }), ALL_MODELS);
	assert.deepEqual(resolveOptions({ nodion: { coding_plan_only: true, extra: 1 } }), {
		options: { codingPlanOnly: true },
		warnings: [],
	});
});

test("a broken section keeps every model and names the problem", () => {
	for (const nodion of [[], "yes", null, 3]) {
		assert.deepEqual(resolveOptions({ nodion }), {
			options: { codingPlanOnly: false },
			warnings: ['settings.json: "nodion" must be an object; showing all Nodion models.'],
		});
	}
	assert.deepEqual(resolveOptions({ nodion: { coding_plan_only: "yes" } }), {
		options: { codingPlanOnly: false },
		warnings: [CODING_PLAN_WARNING],
	});
});

test("a full provider block lands unchanged", () => {
	assert.deepEqual(
		resolveOptions({
			nodion: {
				provider: { only: ["a", "b"], ignore: ["x"], sort: "latency", allow_fallbacks: false },
			},
		}),
		{
			options: {
				codingPlanOnly: false,
				routing: { only: ["a", "b"], ignore: ["x"], sort: "latency", allow_fallbacks: false },
			},
			warnings: [],
		},
	);
});

test("provider lists are trimmed, de-duplicated, and empty ones omitted", () => {
	assert.deepEqual(resolveOptions({ nodion: { provider: { only: ["  a  ", "a", "b"] } } }), {
		options: { codingPlanOnly: false, routing: { only: ["a", "b"] } },
		warnings: [],
	});
	for (const provider of [{}, { only: [] }, { ignore: [] }, { other: true }]) {
		assert.deepEqual(resolveOptions({ nodion: { provider } }), ALL_MODELS);
	}
});

test("every sort is accepted and an unknown sort alone warns", () => {
	for (const sort of ["price", "latency", "throughput", "priority"]) {
		assert.deepEqual(resolveOptions({ nodion: { provider: { sort } } }), {
			options: { codingPlanOnly: false, routing: { sort } },
			warnings: [],
		});
	}
	assert.deepEqual(resolveOptions({ nodion: { provider: { sort: "fast" } } }), {
		options: { codingPlanOnly: false },
		warnings: [SORT_WARNING],
	});
});

test("a provider that is not an object sends no routing", () => {
	for (const provider of [[], "yes", null, 3]) {
		assert.deepEqual(resolveOptions({ nodion: { provider } }), {
			options: { codingPlanOnly: false },
			warnings: [PROVIDER_WARNING],
		});
	}
});

test("an invalid knob drops only itself and a valid sibling still lands", () => {
	const cases = [
		{ provider: { only: "a", sort: "latency" }, routing: { sort: "latency" }, warning: ONLY_WARNING },
		{ provider: { only: ["a", ""], sort: "latency" }, routing: { sort: "latency" }, warning: ONLY_WARNING },
		{ provider: { ignore: 3, sort: "latency" }, routing: { sort: "latency" }, warning: IGNORE_WARNING },
		{ provider: { allow_fallbacks: "no", sort: "latency" }, routing: { sort: "latency" }, warning: FALLBACKS_WARNING },
	];
	for (const { provider, routing, warning } of cases) {
		assert.deepEqual(resolveOptions({ nodion: { provider } }), {
			options: { codingPlanOnly: false, routing },
			warnings: [warning],
		});
	}
});

test("an invalid coding plan still applies valid routing", () => {
	assert.deepEqual(resolveOptions({ nodion: { coding_plan_only: "yes", provider: { only: ["a"] } } }), {
		options: { codingPlanOnly: false, routing: { only: ["a"] } },
		warnings: [CODING_PLAN_WARNING],
	});
	assert.deepEqual(resolveOptions({ nodion: { coding_plan_only: true, provider: { sort: "fast" } } }), {
		options: { codingPlanOnly: true },
		warnings: [SORT_WARNING],
	});
});
