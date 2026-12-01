import assert from "node:assert/strict";
import { test } from "node:test";

import type { ProviderStreams } from "@earendil-works/pi-ai";
import { isProviderSort, PROVIDER_SORTS, withProviderRouting } from "./routing.ts";

test("no routing leaves the API object untouched", () => {
	const api = { stream: () => undefined, streamSimple: () => undefined } as unknown as ProviderStreams;
	assert.equal(withProviderRouting(api, undefined), api);
});

test("both stream entry points receive the routing and keep existing sampling params", () => {
	const routing = { only: ["provider-a"], sort: "latency" } as const;
	const seen: Array<Record<string, unknown>> = [];
	const api = {
		stream: (model: Record<string, unknown>) => seen.push(model),
		streamSimple: (model: Record<string, unknown>) => seen.push(model),
	} as unknown as ProviderStreams;
	const model = { id: "model", samplingParams: { grammar: "x" } };
	const wrapped = withProviderRouting(api, routing);
	wrapped.stream(model as never, {} as never);
	wrapped.streamSimple(model as never, {} as never);
	assert.equal(seen.length, 2);
	for (const received of seen) assert.deepEqual(received.samplingParams, { grammar: "x", provider: routing });
	assert.deepEqual(model, { id: "model", samplingParams: { grammar: "x" } });
});

test("a model without sampling params gains only the routing", () => {
	const routing = { sort: "throughput", allow_fallbacks: true } as const;
	const seen: Array<Record<string, unknown>> = [];
	const api = {
		stream: (model: Record<string, unknown>) => seen.push(model),
		streamSimple: (model: Record<string, unknown>) => seen.push(model),
	} as unknown as ProviderStreams;
	const wrapped = withProviderRouting(api, routing);
	wrapped.stream({ id: "model" } as never, {} as never);
	wrapped.streamSimple({ id: "model" } as never, {} as never);
	assert.equal(seen.length, 2);
	for (const received of seen) assert.deepEqual(received.samplingParams, { provider: routing });
});

test("deferred callbacks are forwarded and only the four sorts pass the guard", () => {
	const fetchDeferred = () => undefined;
	const cancelDeferred = async () => undefined;
	const api = {
		stream: () => undefined,
		streamSimple: () => undefined,
		fetchDeferred,
		cancelDeferred,
	} as unknown as ProviderStreams;
	const wrapped = withProviderRouting(api, { sort: "price" });
	assert.equal(wrapped.fetchDeferred, fetchDeferred);
	assert.equal(wrapped.cancelDeferred, cancelDeferred);

	for (const value of PROVIDER_SORTS) assert.equal(isProviderSort(value), true);
	for (const value of ["fast", "Price", "", 1, null, undefined, [], {}, ["price"]]) {
		assert.equal(isProviderSort(value), false);
	}
});
