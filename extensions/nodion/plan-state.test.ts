import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

import {
	NO_KEY_MESSAGE,
	NO_PLAN_MESSAGE,
	PLAN_ENDED_MESSAGE,
	UNAUTHORIZED_MESSAGE,
	type CodingPlan,
	type PlanFetch,
	type PlanRequest,
} from "./plan.ts";
import { createPlanState, MIN_FETCH_GAP_MS, type PlanState, type PlanStateDeps } from "./plan-state.ts";

function plan(overrides: Partial<CodingPlan> = {}): CodingPlan {
	const window = { usedPercent: 10, resetsAt: new Date("2026-11-29T17:47:41Z"), windowSeconds: 18000 };
	return {
		planCode: "go",
		planName: "Go",
		status: "active",
		walletOverage: false,
		session: window,
		week: window,
		month: window,
		...overrides,
	};
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
	const { promise, resolve } = Promise.withResolvers<T>();
	return { promise, resolve };
}

interface Publish {
	plan: CodingPlan | undefined;
	fetchedAt: Date | undefined;
}

interface Harness {
	state: PlanState;
	requests: PlanRequest[];
	publishes: Publish[];
	intervals: Array<{ fn: () => void; ms: number; token: unknown }>;
	cleared: unknown[];
	results: Array<PlanFetch | (() => Promise<PlanFetch>)>;
	advance(ms: number): void;
	setKey(value: string | undefined): void;
}

function harness(initial: { key?: string; baseUrl?: string } = {}): Harness {
	let time = 1_000;
	let key = initial.key;
	const baseUrl = initial.baseUrl;
	const results: Harness["results"] = [];
	const requests: PlanRequest[] = [];
	const publishes: Publish[] = [];
	const intervals: Harness["intervals"] = [];
	const cleared: unknown[] = [];
	let resultIndex = 0;

	const deps: PlanStateDeps = {
		getApiKey: async () => key,
		baseUrl: () => baseUrl,
		fetchPlan: async (request) => {
			requests.push(request);
			const next = results[resultIndex++];
			if (typeof next === "function") return next();
			return next ?? { ok: false, reason: "failed", message: "no queued result" };
		},
		onPublish: (published, fetchedAt) => publishes.push({ plan: published, fetchedAt }),
		now: () => time,
		setInterval: (fn, ms) => {
			const token = { id: intervals.length + 1 };
			intervals.push({ fn, ms, token });
			return token;
		},
		clearInterval: (handle) => cleared.push(handle),
	};

	return {
		state: createPlanState(deps),
		requests,
		publishes,
		intervals,
		cleared,
		results,
		advance: (ms) => {
			time += ms;
		},
		setKey: (value) => {
			key = value;
		},
	};
}

test("a successful load publishes the plan and its fetch date", async () => {
	const h = harness({ key: "test-key" });
	const fetched = plan();
	h.results.push({ ok: true, plan: fetched });

	const view = await h.state.load(true);
	assert.deepEqual(view, { plan: fetched, updatedAt: new Date(1_000), loading: false });
	assert.deepEqual(h.state.current(), view);
	assert.deepEqual(h.publishes, [{ plan: fetched, fetchedAt: new Date(1_000) }]);
	assert.equal(h.requests.length, 1);
	assert.equal(h.requests[0]?.apiKey, "test-key");
	assert.equal(h.requests[0]?.baseUrl, undefined);
});

test("current() never starts a request", () => {
	const h = harness({ key: "test-key" });
	assert.deepEqual(h.state.current(), { loading: false });
	assert.equal(h.requests.length, 0);
});

test("the 30-second gap throttles a non-forced load", async () => {
	const h = harness({ key: "test-key" });
	h.results.push({ ok: true, plan: plan() }, { ok: true, plan: plan({ planName: "Second" }) });

	await h.state.load(true);
	h.advance(MIN_FETCH_GAP_MS - 1);
	const throttled = await h.state.load(false);
	assert.equal(h.requests.length, 1);
	assert.equal(throttled.plan?.planName, "Go");
	assert.equal(throttled.loading, false);

	h.advance(1);
	const refreshed = await h.state.load(false);
	assert.equal(h.requests.length, 2);
	assert.equal(refreshed.plan?.planName, "Second");
});

test("load(true) bypasses the gap after the previous attempt settles", async () => {
	const h = harness({ key: "test-key" });
	h.results.push({ ok: true, plan: plan() }, { ok: true, plan: plan({ planName: "Second" }) });

	await h.state.load(true);
	const view = await h.state.load(true);
	assert.equal(h.requests.length, 2);
	assert.equal(view.plan?.planName, "Second");
});

test("concurrent loads share one request and a settled one does not stick", async () => {
	const h = harness({ key: "test-key" });
	const gate = deferred<PlanFetch>();
	h.results.push(() => gate.promise, { ok: true, plan: plan({ planName: "Later" }) });

	const first = h.state.load(true);
	const second = h.state.load(true);
	await delay(0);
	assert.equal(h.requests.length, 1);

	gate.resolve({ ok: true, plan: plan() });
	const [a, b] = await Promise.all([first, second]);
	assert.deepEqual(a, b);

	const next = await h.state.load(true);
	assert.equal(h.requests.length, 2);
	assert.equal(next.plan?.planName, "Later");
});

test("a missing key clears the prior plan without a request", async () => {
	const h = harness({ key: "test-key" });
	h.results.push({ ok: true, plan: plan() });
	await h.state.load(true);

	h.setKey(undefined);
	const view = await h.state.load(true);
	assert.deepEqual(view, { error: NO_KEY_MESSAGE, loading: false });
	assert.equal(h.requests.length, 1);
	assert.equal(h.state.current().plan, undefined);
	assert.equal(h.state.current().updatedAt, undefined);
	assert.deepEqual(h.publishes.at(-1), { plan: undefined, fetchedAt: undefined });
});

for (const [reason, message] of [
	["no_plan", NO_PLAN_MESSAGE],
	["ended", PLAN_ENDED_MESSAGE],
	["unauthorized", UNAUTHORIZED_MESSAGE],
] as const) {
	test(`${reason} clears the current plan`, async () => {
		const h = harness({ key: "test-key" });
		h.results.push({ ok: true, plan: plan() }, { ok: false, reason, message });

		await h.state.load(true);
		const view = await h.state.load(true);
		assert.deepEqual(view, { error: message, loading: false });
		assert.equal(h.state.current().plan, undefined);
		assert.equal(h.state.current().updatedAt, undefined);
	});
}

test("a failed refresh keeps the last good plan and reports the error", async () => {
	const h = harness({ key: "test-key" });
	const fetched = plan();
	h.results.push({ ok: true, plan: fetched }, { ok: false, reason: "failed", message: "boom" });

	await h.state.load(true);
	const view = await h.state.load(true);
	assert.equal(view.error, "boom");
	assert.deepEqual(view.plan, fetched);
	assert.equal(view.updatedAt?.getTime(), 1_000);
	assert.deepEqual(h.state.current().plan, fetched);
	assert.equal(h.state.current().updatedAt?.getTime(), 1_000);
});

test("a first failure leaves no plan and returns the error", async () => {
	const h = harness({ key: "test-key" });
	h.results.push({ ok: false, reason: "failed", message: "down" });

	const view = await h.state.load(true);
	assert.deepEqual(view, { error: "down", loading: false });
	assert.equal(h.state.current().plan, undefined);
});

test("reset aborts and ignores the old result", async () => {
	const h = harness({ key: "test-key" });
	const gate = deferred<PlanFetch>();
	h.results.push(() => gate.promise, { ok: true, plan: plan({ planName: "Fresh" }) });

	const pending = h.state.load(true);
	await delay(0);
	const signal = h.requests[0]?.signal;
	assert.ok(signal);
	h.state.reset();
	assert.equal(signal.aborted, true);

	gate.resolve({ ok: true, plan: plan({ planName: "Stale" }) });
	const stale = await pending;
	assert.equal(stale.plan, undefined);
	assert.equal(h.publishes.some((entry) => entry.plan?.planName === "Stale"), false);

	const fresh = await h.state.load(true);
	assert.equal(fresh.plan?.planName, "Fresh");
	assert.equal(h.publishes.at(-1)?.plan?.planName, "Fresh");
});

test("dispose aborts, stops polling and ignores a late result", async () => {
	const h = harness({ key: "test-key" });
	const gate = deferred<PlanFetch>();
	h.results.push(() => gate.promise);

	h.state.startPolling(1_000);
	const token = h.intervals[0]?.token;
	const pending = h.state.load(true);
	await delay(0);
	const signal = h.requests[0]?.signal;
	h.state.dispose();
	assert.equal(signal?.aborted, true);
	assert.deepEqual(h.cleared, [token]);

	gate.resolve({ ok: true, plan: plan() });
	const late = await pending;
	assert.equal(late.plan, undefined);
	assert.equal(h.publishes.length, 0);
	assert.equal(h.state.current().plan, undefined);

	h.intervals[0]?.fn();
	await delay(0);
	assert.equal(h.requests.length, 1);
});

test("polling registers once, fetches on tick and clears on stop", async () => {
	const h = harness({ key: "test-key" });
	h.results.push({ ok: true, plan: plan({ planName: "Polled" }) });

	h.state.startPolling(1_000);
	h.state.startPolling(1_000);
	assert.equal(h.intervals.length, 1);
	assert.equal(h.intervals[0]?.ms, 1_000);

	h.intervals[0]?.fn();
	await delay(0);
	assert.equal(h.requests.length, 1);
	assert.equal(h.state.current().plan?.planName, "Polled");

	h.state.stopPolling();
	assert.deepEqual(h.cleared, [h.intervals[0]?.token]);
	h.state.startPolling(2_000);
	assert.equal(h.intervals.length, 2);
});

test("forwards the configured base URL", async () => {
	const h = harness({ key: "test-key", baseUrl: "https://gateway.test/v1" });
	h.results.push({ ok: true, plan: plan() });

	await h.state.load(true);
	assert.equal(h.requests[0]?.baseUrl, "https://gateway.test/v1");
});
