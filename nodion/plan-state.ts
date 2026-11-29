// Owns the plan refresh throttle, in-flight request, polling and generation guard; no Pi imports.
import { NO_KEY_MESSAGE, type CodingPlan, type PlanFetch, type PlanRequest, type PlanView } from "./plan.ts";

export const MIN_FETCH_GAP_MS = 30_000;

export interface PlanStateDeps {
	getApiKey: () => Promise<string | undefined>;
	baseUrl: () => string | undefined;
	fetchPlan: (request: PlanRequest) => Promise<PlanFetch>;
	onPublish: (plan: CodingPlan | undefined, fetchedAt: Date | undefined) => void;
	now?: () => number;
	setInterval?: (fn: () => void, ms: number) => unknown;
	clearInterval?: (handle: unknown) => void;
}

export interface PlanState {
	load(force: boolean): Promise<PlanView>;
	current(): PlanView;
	startPolling(intervalMs: number): void;
	stopPolling(): void;
	reset(): void;
	dispose(): void;
}

export function createPlanState(deps: PlanStateDeps): PlanState {
	const now = deps.now ?? Date.now;
	const schedule = deps.setInterval ?? setInterval;
	const cancel = deps.clearInterval ?? clearInterval;

	let plan: CodingPlan | undefined;
	let fetchedAt: Date | undefined;
	let lastAttemptAt: number | undefined;
	let inFlight: Promise<PlanView> | undefined;
	let abort: AbortController | undefined;
	let poll: unknown;
	let closed = false;
	let generation = 0;

	function viewOf(loading: boolean): PlanView {
		return {
			...(plan ? { plan } : {}),
			...(fetchedAt ? { updatedAt: fetchedAt } : {}),
			loading,
		};
	}

	function publish(): void {
		deps.onPublish(plan, fetchedAt);
	}

	async function run(gen: number): Promise<PlanView> {
		const apiKey = await deps.getApiKey();
		if (gen !== generation || closed) return viewOf(false);

		if (!apiKey) {
			plan = undefined;
			fetchedAt = undefined;
			publish();
			return { error: NO_KEY_MESSAGE, loading: false };
		}

		const controller = new AbortController();
		abort = controller;
		let result: PlanFetch;
		try {
			result = await deps.fetchPlan({ apiKey, baseUrl: deps.baseUrl(), signal: controller.signal });
		} catch (error) {
			result = {
				ok: false,
				reason: "failed",
				message: `Nodion plan request failed: ${error instanceof Error ? error.message : String(error)}`,
			};
		} finally {
			if (abort === controller) abort = undefined;
		}
		if (gen !== generation || closed) return viewOf(false);

		if (result.ok) {
			plan = result.plan;
			fetchedAt = new Date(now());
			publish();
			return { plan, updatedAt: fetchedAt, loading: false };
		}

		if (result.reason === "failed") {
			publish();
			return { ...viewOf(false), error: result.message };
		}

		// no_plan, ended and unauthorized all mean the cached plan is no longer valid.
		plan = undefined;
		fetchedAt = undefined;
		publish();
		return { error: result.message, loading: false };
	}

	async function load(force: boolean): Promise<PlanView> {
		if (closed) return viewOf(false);
		if (inFlight) return inFlight;
		if (!force && lastAttemptAt !== undefined && now() - lastAttemptAt < MIN_FETCH_GAP_MS) return viewOf(false);

		lastAttemptAt = now();
		const gen = generation;
		const promise = run(gen);
		inFlight = promise;
		void promise.finally(() => {
			if (inFlight === promise) inFlight = undefined;
		});
		return promise;
	}

	function startPolling(intervalMs: number): void {
		if (poll !== undefined) return;
		poll = schedule(() => {
			if (!closed) void load(true);
		}, intervalMs);
	}

	function stopPolling(): void {
		if (poll !== undefined) {
			cancel(poll);
			poll = undefined;
		}
	}

	function reset(): void {
		generation++;
		closed = false;
		plan = undefined;
		fetchedAt = undefined;
		lastAttemptAt = undefined;
		inFlight = undefined;
		abort?.abort();
		abort = undefined;
		stopPolling();
	}

	function dispose(): void {
		generation++;
		closed = true;
		abort?.abort();
		abort = undefined;
		stopPolling();
		inFlight = undefined;
	}

	return {
		load,
		current: () => viewOf(false),
		startPolling,
		stopPolling,
		reset,
		dispose,
	};
}
