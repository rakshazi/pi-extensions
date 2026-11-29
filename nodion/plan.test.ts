import assert from "node:assert/strict";
import { test } from "node:test";

import {
	fetchPlan,
	formatAge,
	formatCountdown,
	formatPercent,
	formatResetClock,
	INVALID_RESPONSE_MESSAGE,
	NO_KEY_MESSAGE,
	NO_PLAN_MESSAGE,
	NOT_JSON_MESSAGE,
	PLAN_ENDED_MESSAGE,
	parsePlan,
	renderFooter,
	renderPlanPanel,
	severityOf,
	type FooterStyle,
	type PanelStyle,
	UNAUTHORIZED_MESSAGE,
} from "./plan.ts";

// renderPlanPanel formats reset clocks in the process timezone; pin it so the expectations hold anywhere.
process.env.TZ = "UTC";

function sample(): Record<string, unknown> {
	return {
		object: "coding_plan",
		plan_code: "go",
		plan_name: "Go",
		status: "active",
		wallet_overage: false,
		session: {
			used_percent: 3.063523584,
			resets_at: "2026-11-29T17:47:41.652958Z",
			window_seconds: 18000,
		},
		week: {
			used_percent: 56.043167256,
			resets_at: "2026-12-04T17:14:58.311632Z",
			window_seconds: 604800,
		},
		month: {
			used_percent: 28.021583628,
			resets_at: "2026-12-27T17:14:58.311632Z",
			window_seconds: 2592000,
		},
	};
}

function stubFetch(status: number, body: string): { calls: Array<{ url: string; init: RequestInit }>; fetch: typeof fetch } {
	const calls: Array<{ url: string; init: RequestInit }> = [];
	const fetchImpl = async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
		calls.push({ url: String(url), init: init ?? {} });
		return new Response(body, { status });
	};
	return { calls, fetch: fetchImpl as typeof fetch };
}

const signal = () => AbortSignal.timeout(5000);

test("parses the Nodion sample coding plan", () => {
	const plan = parsePlan(sample());
	assert.equal(plan.planCode, "go");
	assert.equal(plan.planName, "Go");
	assert.equal(plan.status, "active");
	assert.equal(plan.walletOverage, false);
	assert.ok(plan.session);
	assert.equal(plan.session.usedPercent, 3.063523584);
	assert.equal(plan.session.resetsAt?.toISOString(), "2026-11-29T17:47:41.652Z");
	assert.equal(plan.session.windowSeconds, 18000);
	assert.ok(plan.week);
	assert.equal(plan.week.usedPercent, 56.043167256);
	assert.equal(plan.week.resetsAt?.toISOString(), "2026-12-04T17:14:58.311Z");
	assert.equal(plan.week.windowSeconds, 604800);
	assert.ok(plan.month);
	assert.equal(plan.month.usedPercent, 28.021583628);
	assert.equal(plan.month.resetsAt?.toISOString(), "2026-12-27T17:14:58.311Z");
	assert.equal(plan.month.windowSeconds, 2592000);
});

test("falls back on missing labels and status", () => {
	const codeOnly = parsePlan({ ...sample(), plan_name: undefined });
	assert.equal(codeOnly.planName, "go");
	const bare = parsePlan({ ...sample(), plan_name: undefined, plan_code: undefined, status: undefined });
	assert.equal(bare.planName, "Coding plan");
	assert.equal(bare.planCode, "");
	assert.equal(bare.status, "unknown");
});

test("a null resets_at keeps the percentage", () => {
	const plan = parsePlan({ ...sample(), session: { used_percent: 0, resets_at: null, window_seconds: 18000 } });
	assert.ok(plan.session);
	assert.equal(plan.session.resetsAt, null);
	assert.equal(plan.session.usedPercent, 0);
});

test("one malformed window is dropped while the others parse", () => {
	const plan = parsePlan({ ...sample(), week: { used_percent: "half" }, month: undefined });
	assert.ok(plan.session);
	assert.equal(plan.week, undefined);
	assert.equal(plan.month, undefined);
});

test("rejects an empty window set and a foreign object tag", () => {
	assert.throws(() => parsePlan({ object: "coding_plan" }), new Error(INVALID_RESPONSE_MESSAGE));
	assert.throws(
		() => parsePlan({ ...sample(), session: null, week: "nope", month: { resets_at: null } }),
		new Error(INVALID_RESPONSE_MESSAGE),
	);
	assert.throws(() => parsePlan({ ...sample(), object: "list" }), new Error(INVALID_RESPONSE_MESSAGE));
	assert.throws(() => parsePlan([sample()]), new Error(INVALID_RESPONSE_MESSAGE));
});

test("strips control characters from server labels", () => {
	const plan = parsePlan({ ...sample(), plan_name: " Go\n\tPlan\u001b[31m ", status: "active\n" });
	assert.equal(plan.planName, "Go Plan [31m");
	assert.equal(plan.status, "active");
	const c1 = parsePlan({ ...sample(), plan_name: "Go\u009b2J" });
	assert.equal(c1.planName, "Go 2J");
});

test("fetchPlan sends GET with the bearer key", async () => {
	const stub = stubFetch(200, JSON.stringify(sample()));
	const result = await fetchPlan({ apiKey: "test-key", signal: signal() }, stub.fetch);
	assert.equal(stub.calls[0]?.url, "https://api.nodion.ai/v1/plan");
	assert.equal(stub.calls[0]?.init.method, "GET");
	const headers = stub.calls[0]?.init.headers as Record<string, string>;
	assert.equal(headers.accept, "application/json");
	assert.equal(headers.authorization, "Bearer test-key");
	assert.equal(stub.calls[0]?.init.body, undefined);
	assert.ok(result.ok);
	assert.equal(result.plan.planName, "Go");
});

test("fetchPlan trims a custom base URL", async () => {
	const stub = stubFetch(200, JSON.stringify(sample()));
	await fetchPlan({ apiKey: "test-key", baseUrl: "https://example.test/v1/", signal: signal() }, stub.fetch);
	assert.equal(stub.calls[0]?.url, "https://example.test/v1/plan");
});

test("fetchPlan maps 404 error codes", async () => {
	const noPlan = await fetchPlan(
		{ apiKey: "test-key", signal: signal() },
		stubFetch(404, JSON.stringify({ error: { code: "no_coding_plan" } })).fetch,
	);
	assert.deepEqual(noPlan, { ok: false, reason: "no_plan", message: NO_PLAN_MESSAGE });

	const ended = await fetchPlan(
		{ apiKey: "test-key", signal: signal() },
		stubFetch(404, JSON.stringify({ error: { code: "coding_plan_ended" } })).fetch,
	);
	assert.deepEqual(ended, { ok: false, reason: "ended", message: PLAN_ENDED_MESSAGE });

	const bare404 = await fetchPlan({ apiKey: "test-key", signal: signal() }, stubFetch(404, "{}").fetch);
	assert.deepEqual(bare404, { ok: false, reason: "failed", message: "Nodion plan request failed: HTTP 404" });
});

test("fetchPlan maps every other failure", async () => {
	const unauthorized = await fetchPlan({ apiKey: "test-key", signal: signal() }, stubFetch(401, "{}").fetch);
	assert.deepEqual(unauthorized, { ok: false, reason: "unauthorized", message: UNAUTHORIZED_MESSAGE });

	const serverError = await fetchPlan({ apiKey: "test-key", signal: signal() }, stubFetch(500, "{}").fetch);
	assert.deepEqual(serverError, {
		ok: false,
		reason: "failed",
		message: "Nodion plan request failed: HTTP 500",
	});

	const notJson = await fetchPlan({ apiKey: "test-key", signal: signal() }, stubFetch(200, "not json").fetch);
	assert.deepEqual(notJson, { ok: false, reason: "failed", message: NOT_JSON_MESSAGE });

	const badShape = await fetchPlan(
		{ apiKey: "test-key", signal: signal() },
		stubFetch(200, JSON.stringify({ object: "list" })).fetch,
	);
	assert.deepEqual(badShape, { ok: false, reason: "failed", message: INVALID_RESPONSE_MESSAGE });

	const rejecting = (async () => {
		throw new Error("boom");
	}) as typeof fetch;
	const network = await fetchPlan({ apiKey: "test-key", signal: signal() }, rejecting);
	assert.deepEqual(network, { ok: false, reason: "failed", message: "Nodion plan request failed: boom" });
});

const identityFooter = (): FooterStyle => ({ fg: (_token, text) => text });
const identityPanel = (): PanelStyle => ({
	fg: (_token, text) => text,
	bold: (text) => text,
	width: (text) => text.length,
});

function samplePlan() {
	return parsePlan(sample());
}

const NOW = new Date("2026-11-29T13:03:00Z");

test("severityOf uses Pi's footer thresholds", () => {
	assert.equal(severityOf(0), "normal");
	assert.equal(severityOf(70), "normal");
	assert.equal(severityOf(70.1), "warning");
	assert.equal(severityOf(90), "warning");
	assert.equal(severityOf(90.1), "danger");
	assert.equal(severityOf(100), "danger");
	assert.equal(severityOf(Number.NaN), "normal");
});

test("formatPercent clamps, rounds and keeps live sub-percent values visible", () => {
	assert.equal(formatPercent(0, 1), "0.0");
	assert.equal(formatPercent(3.063523584, 1), "3.1");
	assert.equal(formatPercent(150, 0), "100");
	assert.equal(formatPercent(0.4, 0), "<1");
	assert.equal(formatPercent(0.04, 1), "<0.1");
	assert.equal(formatPercent(-5), "0");
	assert.equal(formatPercent(Number.NaN), "-");
});

test("formatCountdown drops lower units", () => {
	assert.equal(formatCountdown(new Date("2026-11-29T17:47:41Z"), NOW), "4h 44m");
	assert.equal(formatCountdown(new Date("2026-12-04T17:14:58Z"), NOW), "5d 4h");
	assert.equal(formatCountdown(new Date("2026-12-27T17:14:58Z"), NOW), "28d 4h");
	assert.equal(formatCountdown(new Date(NOW.getTime() + 59_000), NOW), "<1m");
	assert.equal(formatCountdown(new Date(NOW.getTime() - 1), NOW), "now");
	assert.equal(formatCountdown(null, NOW), undefined);
});

test("formatAge uses coarse recent units", () => {
	assert.equal(formatAge(new Date(NOW.getTime() - 5_000), NOW), "just now");
	assert.equal(formatAge(new Date(NOW.getTime() - 42_000), NOW), "42s ago");
	assert.equal(formatAge(new Date(NOW.getTime() - 180_000), NOW), "3m ago");
	assert.equal(formatAge(new Date(NOW.getTime() - 7_200_000), NOW), "2h ago");
	assert.equal(formatAge(undefined, NOW), undefined);
});

test("formatResetClock pins UTC output", () => {
	assert.equal(formatResetClock(new Date("2026-11-29T17:47:41Z"), 18000, "UTC"), "17:47");
	assert.equal(formatResetClock(new Date("2026-12-04T17:14:58Z"), 604800, "UTC"), "Dec 4, 17:14");
	assert.equal(formatResetClock(new Date("2026-12-27T17:14:58Z"), 2592000, "UTC"), "Dec 27, 17:14");
});

test("renderFooter aligns percentages with no-break spaces", () => {
	const plan = samplePlan();
	assert.equal(
		renderFooter(plan, identityFooter()),
		"5h \u00A0\u00A03% · wk \u00A056% · mo \u00A028%",
	);
	const idle = parsePlan({ ...sample(), session: { used_percent: 0, resets_at: null, window_seconds: 18000 } });
	assert.equal(
		renderFooter(idle, identityFooter()),
		"5h \u00A0\u00A0\u00A0- · wk \u00A056% · mo \u00A028%",
	);
	assert.ok(renderFooter({ ...plan, status: "past_due" }, identityFooter()).startsWith("! 5h"));
	assert.ok(renderFooter({ ...plan, status: "pending_payment" }, identityFooter()).startsWith("! 5h"));

	const high = parsePlan({ ...sample(), session: { used_percent: 150, resets_at: "2026-11-29T17:47:41Z", window_seconds: 18000 } });
	assert.ok(renderFooter(high, identityFooter()).includes("5h 100%"));
	const tiny = parsePlan({ ...sample(), session: { used_percent: 0.4, resets_at: "2026-11-29T17:47:41Z", window_seconds: 18000 } });
	assert.ok(renderFooter(tiny, identityFooter()).includes("5h \u00A0<1%"));
});

test("renderPlanPanel draws the sample card at 56 columns", () => {
	const lines = renderPlanPanel({ plan: samplePlan(), updatedAt: NOW, loading: false }, 56, NOW, identityPanel());
	assert.equal(lines[0]?.length, 56);
	assert.ok(lines[0]?.startsWith("╭─ Nodion coding plan "));
	assert.ok(lines[0]?.endsWith("╮"));
	for (const line of lines) assert.ok(line.length <= 56, line);
	const content = lines.slice(1, -1);
	for (const line of content) assert.ok(line.endsWith("│"), line);
	assert.ok(lines.some((line) => line.includes("5h") && line.includes("3.1%") && line.includes("█░░░░░░░░░") && line.includes("in 4h 44m") && line.includes("17:47")));
	assert.ok(lines.some((line) => line.includes("week") && line.includes("56.0%") && line.includes("██████░░░░") && line.includes("in 5d 4h") && line.includes("Dec 4, 17:14")));
	assert.ok(lines.some((line) => line.includes("month") && line.includes("28.0%") && line.includes("███░░░░░░░") && line.includes("in 28d 4h") && line.includes("Dec 27, 17:14")));
});

test("renderPlanPanel keeps countdowns but drops clocks at 40 columns", () => {
	const lines = renderPlanPanel({ plan: samplePlan(), updatedAt: NOW, loading: false }, 40, NOW, identityPanel());
	for (const line of lines) assert.ok(line.length <= 40, line);
	const text = lines.join("\n");
	assert.ok(text.includes("in 4h 44m"));
	assert.ok(text.includes("in 5d 4h"));
	assert.ok(text.includes("in 28d 4h"));
	assert.ok(!text.includes("17:47"));
	assert.ok(!text.includes("Dec 4, 17:14"));
});

test("renderPlanPanel drops the meter at 30 columns and keeps percentages", () => {
	const lines = renderPlanPanel({ plan: samplePlan(), updatedAt: NOW, loading: false }, 30, NOW, identityPanel());
	for (const line of lines) assert.ok(line.length <= 30, line);
	const text = lines.join("\n");
	assert.ok(!text.includes("█"));
	assert.ok(!text.includes("░"));
	assert.ok(text.includes("3.1%"));
	assert.ok(text.includes("56.0%"));
	assert.ok(text.includes("28.0%"));
});

test("renderPlanPanel survives 20 columns with the percentages", () => {
	const lines = renderPlanPanel({ plan: samplePlan(), updatedAt: NOW, loading: false }, 20, NOW, identityPanel());
	for (const line of lines) assert.ok(line.length <= 20, line);
	const text = lines.join("\n");
	assert.ok(text.includes("3.1%"));
	assert.ok(text.includes("56.0%"));
	assert.ok(text.includes("28.0%"));
});

test("renderPlanPanel names an idle session", () => {
	const idle = parsePlan({ ...sample(), session: { used_percent: 0, resets_at: null, window_seconds: 18000 } });
	const text = renderPlanPanel({ plan: idle, loading: false }, 56, NOW, identityPanel()).join("\n");
	assert.ok(text.includes("no session running"));
});

test("renderPlanPanel draws missing windows as dashes", () => {
	const sessionOnly = parsePlan({ object: "coding_plan", session: sample().session });
	const lines = renderPlanPanel({ plan: sessionOnly, loading: false }, 56, NOW, identityPanel());
	const week = lines.find((line) => line.includes("week"));
	const month = lines.find((line) => line.includes("month"));
	assert.ok(week?.includes("-"));
	assert.ok(month?.includes("-"));
});

test("renderPlanPanel shows an error-only view", () => {
	const text = renderPlanPanel({ error: NO_KEY_MESSAGE, loading: false }, 56, NOW, identityPanel()).join("\n");
	assert.ok(text.includes(`! ${NO_KEY_MESSAGE}`));
	assert.ok(text.includes("esc close · r refresh"));
});

test("renderPlanPanel shows the initial loading state", () => {
	const text = renderPlanPanel({ loading: true }, 56, NOW, identityPanel()).join("\n");
	assert.ok(text.includes("Loading Nodion plan usage…"));
});

test("renderPlanPanel truncates a 100-character plan name inside the card", () => {
	const plan = { ...samplePlan(), planName: "n".repeat(100) };
	const lines = renderPlanPanel({ plan, loading: false }, 56, NOW, identityPanel());
	for (const line of lines) assert.ok(line.length <= 56, line);
	for (const line of lines.slice(1, -1)) assert.ok(line.endsWith("│"), line);
});

test("renderPlanPanel budgets wide glyphs with the supplied width function", () => {
	const cjkWidth = (text: string): number =>
		Array.from(text).reduce((sum, character) => sum + (/[\u4E00-\u9FFF]/.test(character) ? 2 : 1), 0);
	const style = { fg: (_token: string, text: string) => text, bold: (text: string) => text, width: cjkWidth };
	const plan = { ...samplePlan(), planName: "编码计划超额使用情况说明编码计划超额使用情况说明" };
	const lines = renderPlanPanel({ plan, loading: false }, 56, NOW, style);
	for (const line of lines) assert.ok(cjkWidth(line) <= 56, line);
	for (const line of lines.slice(1, -1)) assert.ok(line.endsWith("│"), line);
});
