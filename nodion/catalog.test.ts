import assert from "node:assert/strict";
import { test } from "node:test";

import { fetchCatalog, onlyCodingPlanModels, parseCatalog } from "./catalog.ts";

function model(overrides: Record<string, unknown>): Record<string, unknown> {
	return { id: "vendor/chat", kind: "chat", ...overrides };
}

function stubFetch(status: number, body: string): { calls: Array<{ url: string; init: RequestInit }>; fetch: typeof fetch } {
	const calls: Array<{ url: string; init: RequestInit }> = [];
	const fetchImpl = async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
		calls.push({ url: String(url), init: init ?? {} });
		return new Response(body, { status });
	};
	return { calls, fetch: fetchImpl as typeof fetch };
}

test("maps a ready chat model with prices, limits and images", () => {
	const [mapped] = parseCatalog([
		model({
			name: " Chat One ",
			context_length: 1_048_576,
			max_output_length: 32_768,
			input_modalities: ["text", "image"],
			max_images: 2,
			coding_plan: true,
			pricing: {
				prompt: "0.000003",
				completion: "0.000015",
				input_cache_read: "0.0000003",
				input_cache_write: "0.000003",
			},
		}),
	]);
	assert.ok(mapped);
	assert.equal(mapped.id, "vendor/chat");
	assert.equal(mapped.name, "Chat One");
	assert.equal(mapped.api, "openai-completions");
	assert.equal(mapped.provider, "nodion");
	assert.equal(mapped.baseUrl, "https://api.nodion.ai/v1");
	assert.deepEqual(mapped.cost, { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3 });
	assert.equal(mapped.contextWindow, 1_048_576);
	assert.equal(mapped.maxTokens, 32_768);
	assert.deepEqual(mapped.input, ["text", "image"]);
	assert.equal(mapped.inputLimits?.images?.maxPerMessage, 2);
	assert.equal(mapped.codingPlan, true);
});

test("rounds a sixth-decimal price to 0.17 per million", () => {
	const [mapped] = parseCatalog([model({ pricing: { prompt: "0.00000017" } })]);
	assert.equal(mapped?.cost.input, 0.17);
});

test("drops non-chat, id-less and unready entries", () => {
	const models = parseCatalog([
		model({ id: "vendor/decision", kind: "decision" }),
		model({ id: "vendor/embeddings", kind: "embeddings" }),
		model({ id: "" }),
		{ kind: "chat" },
		model({ id: "vendor/unready", is_ready: false }),
		model({ id: "vendor/ready" }),
		"nope",
	]);
	assert.deepEqual(
		models.map((entry) => entry.id),
		["vendor/ready"],
	);
	assert.throws(() => parseCatalog("nope"), /Invalid Nodion model list response/);
});

test("maps listed reasoning efforts onto thinking levels", () => {
	const [mapped] = parseCatalog([model({ supported_features: ["reasoning"], reasoning_efforts: ["low", "high", "max"] })]);
	assert.ok(mapped);
	assert.equal(mapped.reasoning, true);
	assert.equal(mapped.compat?.supportsReasoningEffort, true);
	assert.deepEqual(mapped.thinkingLevelMap, {
		off: null,
		minimal: null,
		low: "low",
		medium: null,
		high: "high",
		xhigh: null,
		max: "max",
	});
	const [withNone] = parseCatalog([model({ reasoning_efforts: ["none", "low", "medium", "high"] })]);
	assert.equal(withNone?.thinkingLevelMap?.off, "none");
});

test("a reasoning model with no stages keeps its model default", () => {
	const [mapped] = parseCatalog([model({ supported_features: ["reasoning"], reasoning_efforts: [] })]);
	assert.ok(mapped);
	assert.equal(mapped.reasoning, true);
	assert.equal(mapped.compat?.supportsReasoningEffort, false);
	assert.deepEqual(mapped.thinkingLevelMap, { off: null, minimal: null, low: null, high: null });
	const [plain] = parseCatalog([model({ supported_features: [], reasoning_efforts: [] })]);
	assert.equal(plain?.reasoning, false);
	assert.equal(plain?.thinkingLevelMap, undefined);
});

test("falls back on missing limits and clamps output to the context", () => {
	const [bare] = parseCatalog([model({})]);
	assert.deepEqual(bare?.cost, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
	assert.equal(bare?.contextWindow, 128_000);
	assert.equal(bare?.maxTokens, 16_384);
	assert.deepEqual(bare?.input, ["text"]);
	assert.equal(bare?.inputLimits, undefined);
	const [clamped] = parseCatalog([model({ context_length: 32_768, max_output_length: 65_536 })]);
	assert.equal(clamped?.contextWindow, 32_768);
	assert.equal(clamped?.maxTokens, 32_768);
});

test("onlyCodingPlanModels keeps plan models and fails open on a legacy catalog", () => {
	const models = parseCatalog([
		model({ id: "vendor/plan", coding_plan: true }),
		model({ id: "vendor/plain", coding_plan: false }),
	]);
	assert.deepEqual(
		onlyCodingPlanModels(models).map((entry) => entry.id),
		["vendor/plan"],
	);
	const legacy = models.map(({ codingPlan, ...rest }) => rest);
	assert.equal(onlyCodingPlanModels(legacy).length, 2);
});

test("fetchCatalog requests the trimmed URL and sends no key without a credential", async () => {
	const stub = stubFetch(200, JSON.stringify({ data: [model({})] }));
	const models = await fetchCatalog({ baseUrl: "https://example.test/v1/", signal: AbortSignal.timeout(5000) }, stub.fetch);
	assert.equal(stub.calls[0]?.url, "https://example.test/v1/models");
	const headers = stub.calls[0]?.init.headers as Record<string, string>;
	assert.equal(headers.accept, "application/json");
	assert.equal(headers.authorization, undefined);
	assert.equal(models.length, 1);
});

test("fetchCatalog sends a configured key", async () => {
	const stub = stubFetch(200, JSON.stringify({ data: [model({})] }));
	await fetchCatalog(
		{ baseUrl: "https://example.test/v1/", credential: { key: "nk" }, signal: AbortSignal.timeout(5000) },
		stub.fetch,
	);
	const headers = stub.calls[0]?.init.headers as Record<string, string>;
	assert.equal(headers.authorization, "Bearer nk");
});

test("fetchCatalog reports HTTP failures, bad bodies and an empty catalog", async () => {
	const request = { signal: AbortSignal.timeout(5000) };
	await assert.rejects(fetchCatalog(request, stubFetch(500, "{}").fetch), /Nodion model list request failed: HTTP 500/);
	await assert.rejects(fetchCatalog(request, stubFetch(200, "{}").fetch), /Invalid Nodion model list response/);
	await assert.rejects(
		fetchCatalog(request, stubFetch(200, JSON.stringify({ data: [] })).fetch),
		/Nodion catalog has no chat models/,
	);
	await assert.rejects(
		fetchCatalog(request, stubFetch(200, "<html></html>").fetch),
		/Nodion model list response is not JSON/,
	);
});
