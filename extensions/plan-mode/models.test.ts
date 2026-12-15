import assert from "node:assert/strict";
import { test } from "node:test";

import { buildModelChoices, implementationModels, modelLabel, type ModelLookup } from "./models.ts";

const big = { provider: "acme", id: "big" };
const fast = { provider: "other", id: "fast" };
const local = { provider: "local", id: "small" };

function registryOf(scoped: {
	available?: readonly { provider: string; id: string; thinkingLevel?: "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" }[];
	found?: Record<string, { provider: string; id: string; thinkingLevel?: "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" }>;
	authenticated?: string[];
}): ModelLookup {
	const available = scoped.available ?? [];
	const authenticated = new Set(scoped.authenticated ?? available.map((entry) => `${entry.provider}/${entry.id}`));
	return {
		find: (provider, id) => scoped.found?.[`${provider}/${id}`],
		isAvailable: (provider, id) => authenticated.has(`${provider}/${id}`),
		available: () => available,
	};
}

test("buildModelChoices puts the default first and walks enabled order with duplicates removed", () => {
	const choices = buildModelChoices(big, [fast, big, local, fast]);
	assert.deepEqual(choices, [
		{ provider: "acme", id: "big", default: true },
		{ provider: "other", id: "fast", default: false },
		{ provider: "local", id: "small", default: false },
	]);
});

test("buildModelChoices lets the default inherit a pinned thinking level from enabled", () => {
	const choices = buildModelChoices(big, [
		{ provider: "acme", id: "big", thinkingLevel: "high" },
		{ provider: "other", id: "fast", thinkingLevel: "low" },
	]);
	assert.deepEqual(choices, [
		{ provider: "acme", id: "big", default: true, thinkingLevel: "high" },
		{ provider: "other", id: "fast", default: false, thinkingLevel: "low" },
	]);
});

test("buildModelChoices keeps enabled order without a default marker when no default exists", () => {
	const choices = buildModelChoices(undefined, [fast, local, fast]);
	assert.deepEqual(choices, [
		{ provider: "other", id: "fast", default: false },
		{ provider: "local", id: "small", default: false },
	]);
	assert.ok(choices.every((choice) => !choice.default));
});

test("buildModelChoices returns an empty list for empty inputs and never mutates them", () => {
	assert.deepEqual(buildModelChoices(undefined, []), []);
	const enabled = [{ ...big }];
	const defaultModel = { ...fast, thinkingLevel: "high" as const };
	const beforeEnabled = structuredClone(enabled);
	const beforeDefault = structuredClone(defaultModel);
	buildModelChoices(defaultModel, enabled);
	assert.deepEqual(enabled, beforeEnabled);
	assert.deepEqual(defaultModel, beforeDefault);
});

test("modelLabel formats provider/id with an optional default marker", () => {
	assert.equal(modelLabel({ provider: "acme", id: "big", default: true }), "acme/big (default)");
	assert.equal(modelLabel({ provider: "acme", id: "big", default: false }), "acme/big");
});

test("implementationModels filters an unauthenticated or missing default", () => {
	const registry = registryOf({
		found: { "acme/big": big },
		available: [fast],
		authenticated: ["other/fast"],
	});
	const choices = implementationModels({
		defaultProvider: "acme",
		defaultModel: "big",
		scoped: [],
		enabledConfigured: false,
		registry,
	});
	assert.deepEqual(choices, [{ provider: "other", id: "fast", default: false }]);

	const missing = implementationModels({
		defaultProvider: "acme",
		defaultModel: "gone",
		scoped: [],
		enabledConfigured: true,
		registry,
	});
	assert.deepEqual(missing, []);
});

test("implementationModels uses the scoped list when present", () => {
	const registry = registryOf({
		found: { "acme/big": big },
		available: [fast, local],
		authenticated: ["acme/big", "other/fast"],
	});
	const choices = implementationModels({
		defaultProvider: "acme",
		defaultModel: "big",
		scoped: [fast, { ...local, thinkingLevel: "high" }],
		enabledConfigured: true,
		registry,
	});
	assert.deepEqual(choices, [
		{ provider: "acme", id: "big", default: true },
		{ provider: "other", id: "fast", default: false },
		{ provider: "local", id: "small", default: false, thinkingLevel: "high" },
	]);
});

test("implementationModels adds no enabled candidates when enabledModels is configured while scoped is empty", () => {
	let availableCalls = 0;
	const registry: ModelLookup = {
		find: () => big,
		isAvailable: () => true,
		available: () => {
			availableCalls++;
			return [fast, local];
		},
	};
	const choices = implementationModels({
		defaultProvider: "acme",
		defaultModel: "big",
		scoped: [],
		enabledConfigured: true,
		registry,
	});
	assert.deepEqual(choices, [{ provider: "acme", id: "big", default: true }]);
	assert.equal(availableCalls, 0);
});

test("implementationModels uses registry.available only when scoped is empty and enabledModels is unset", () => {
	let availableCalls = 0;
	const registry: ModelLookup = {
		find: (provider, id) => (provider === "acme" && id === "big" ? big : undefined),
		isAvailable: () => true,
		available: () => {
			availableCalls++;
			return [fast, local];
		},
	};
	const choices = implementationModels({
		defaultProvider: "acme",
		defaultModel: "big",
		scoped: [],
		enabledConfigured: false,
		registry,
	});
	assert.deepEqual(choices, [
		{ provider: "acme", id: "big", default: true },
		{ provider: "other", id: "fast", default: false },
		{ provider: "local", id: "small", default: false },
	]);
	assert.equal(availableCalls, 1);
});
