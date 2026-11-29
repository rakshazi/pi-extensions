// Nodion coding-plan usage: `GET /v1/plan` parsing and fetching, kept free of Pi runtime imports.
import { BASE_URL } from "./catalog.ts";

export const PLAN_TIMEOUT_MS = 10_000;
export const NO_KEY_MESSAGE = "No Nodion API key. Run /login nodion.";
export const NO_PLAN_MESSAGE = "No active Nodion coding plan for this key.";
export const PLAN_ENDED_MESSAGE = "This Nodion coding plan has ended.";
export const UNAUTHORIZED_MESSAGE = "Nodion API key was rejected. Run /login nodion.";
export const INVALID_RESPONSE_MESSAGE = "Invalid Nodion plan response";
export const NOT_JSON_MESSAGE = "Nodion plan response is not JSON";

export interface PlanWindow {
	usedPercent: number;
	resetsAt: Date | null;
	windowSeconds: number | undefined;
}

export interface CodingPlan {
	planCode: string;
	planName: string;
	status: string;
	walletOverage: boolean;
	session?: PlanWindow;
	week?: PlanWindow;
	month?: PlanWindow;
}

export interface PlanRequest {
	apiKey: string;
	baseUrl?: string;
	signal: AbortSignal;
}

export type PlanFetch =
	| { ok: true; plan: CodingPlan }
	| { ok: false; reason: "no_plan" | "ended" | "unauthorized" | "failed"; message: string };

/** A server-supplied label with C0 and C1 control bytes collapsed, so it cannot break a card or footer row. */
function cleanText(value: unknown): string {
	return typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").replace(/ +/g, " ").trim() : "";
}

/** One percentage window, or undefined when it carries no usable percentage. */
function readWindow(value: unknown): PlanWindow | undefined {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
	const usedPercent = "used_percent" in value ? value.used_percent : undefined;
	if (typeof usedPercent !== "number" || !Number.isFinite(usedPercent)) return undefined;

	let resetsAt: Date | null = null;
	const rawReset = "resets_at" in value ? value.resets_at : undefined;
	if (typeof rawReset === "string") {
		const date = new Date(rawReset);
		if (Number.isFinite(date.getTime())) resetsAt = date;
	}

	let windowSeconds: number | undefined;
	const rawSeconds = "window_seconds" in value ? value.window_seconds : undefined;
	if (typeof rawSeconds === "number" && Number.isFinite(rawSeconds) && rawSeconds > 0) {
		windowSeconds = Math.trunc(rawSeconds);
	}

	return { usedPercent, resetsAt, windowSeconds };
}

/** Maps a `coding_plan` payload; throws when the object tag or every window is missing. */
export function parsePlan(payload: unknown): CodingPlan {
	if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
		throw new Error(INVALID_RESPONSE_MESSAGE);
	}
	if (!("object" in payload) || payload.object !== "coding_plan") throw new Error(INVALID_RESPONSE_MESSAGE);

	const session = readWindow(payload.session);
	const week = readWindow(payload.week);
	const month = readWindow(payload.month);
	if (!session && !week && !month) throw new Error(INVALID_RESPONSE_MESSAGE);

	const planCode = cleanText(payload.plan_code);
	const planName = cleanText(payload.plan_name) || planCode || "Coding plan";
	const status = cleanText(payload.status) || "unknown";

	return {
		planCode,
		planName,
		status,
		walletOverage: payload.wallet_overage === true,
		...(session ? { session } : {}),
		...(week ? { week } : {}),
		...(month ? { month } : {}),
	};
}

/** The `error.code` of a Nodion error body, when it has one. */
function readErrorCode(payload: unknown): string | undefined {
	const error =
		typeof payload === "object" && payload !== null && !Array.isArray(payload) && "error" in payload
			? payload.error
			: undefined;
	if (typeof error !== "object" || error === null || Array.isArray(error)) return undefined;
	const code = "code" in error ? error.code : undefined;
	return typeof code === "string" ? code : undefined;
}

/** Fetches the coding plan; every failure returns a reason and a message a card can print. */
export async function fetchPlan(request: PlanRequest, fetchImpl: typeof fetch = fetch): Promise<PlanFetch> {
	const baseUrl = (request.baseUrl ?? BASE_URL).replace(/\/+$/, "");

	let response: Response;
	try {
		response = await fetchImpl(`${baseUrl}/plan`, {
			method: "GET",
			headers: {
				accept: "application/json",
				authorization: `Bearer ${request.apiKey}`,
			},
			signal: AbortSignal.any([request.signal, AbortSignal.timeout(PLAN_TIMEOUT_MS)]),
		});
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return { ok: false, reason: "failed", message: `Nodion plan request failed: ${message}` };
	}

	// Best effort: a non-2xx response may carry no JSON at all, and only the status matters there.
	let payload: unknown;
	let parsed = false;
	try {
		payload = await response.json();
		parsed = true;
	} catch {
		// Left undefined on purpose.
	}

	if (response.status === 404) {
		const code = readErrorCode(payload);
		if (code === "no_coding_plan") return { ok: false, reason: "no_plan", message: NO_PLAN_MESSAGE };
		if (code === "coding_plan_ended") return { ok: false, reason: "ended", message: PLAN_ENDED_MESSAGE };
		return { ok: false, reason: "failed", message: "Nodion plan request failed: HTTP 404" };
	}
	if (response.status === 401) return { ok: false, reason: "unauthorized", message: UNAUTHORIZED_MESSAGE };
	if (!response.ok) {
		return { ok: false, reason: "failed", message: `Nodion plan request failed: HTTP ${response.status}` };
	}
	if (!parsed) return { ok: false, reason: "failed", message: NOT_JSON_MESSAGE };

	try {
		return { ok: true, plan: parsePlan(payload) };
	} catch (error) {
		return { ok: false, reason: "failed", message: error instanceof Error ? error.message : String(error) };
	}
}

export type Severity = "normal" | "warning" | "danger";
export type FooterToken = "dim" | "text" | "warning" | "error";
export type PanelToken = "accent" | "border" | "dim" | "text" | "success" | "warning" | "error";

export interface FooterSegment {
	text: string;
	token: FooterToken;
}

export interface FooterStyle {
	fg(token: FooterToken, text: string): string;
}

export interface PanelStyle {
	fg(token: PanelToken, text: string): string;
	bold(text: string): string;
	width(text: string): number;
}

export interface PlanView {
	plan?: CodingPlan;
	error?: string;
	updatedAt?: Date;
	loading: boolean;
}

/** Pi's footer thresholds: over 90% is danger, over 70% warning, NaN stays normal. */
export function severityOf(usedPercent: number): Severity {
	const clamped = Math.min(100, Math.max(0, usedPercent));
	if (clamped > 90) return "danger";
	if (clamped > 70) return "warning";
	return "normal";
}

/** A percentage without its sign, clamped to 0..100 and floored at "<1" when rounding hides a live value. */
export function formatPercent(usedPercent: number, decimals = 0): string {
	if (!Number.isFinite(usedPercent)) return "-";
	const digits = Number.isFinite(decimals) ? Math.max(0, Math.trunc(decimals)) : 0;
	const clamped = Math.min(100, Math.max(0, usedPercent));
	const rounded = clamped.toFixed(digits);
	if (Number(rounded) === 0 && clamped > 0) return `<${(1 / 10 ** digits).toFixed(digits)}`;
	return rounded;
}

/** The remaining time to a reset, coarse enough for a footer or a card row. */
export function formatCountdown(resetsAt: Date | null, now: Date): string | undefined {
	if (!resetsAt) return undefined;
	const delta = resetsAt.getTime() - now.getTime();
	if (!Number.isFinite(delta)) return undefined;
	if (delta <= 0) return "now";
	if (delta < 60_000) return "<1m";
	const minutes = Math.floor(delta / 60_000);
	if (minutes < 60) return `${minutes}m`;
	const hours = Math.floor(delta / 3_600_000);
	if (delta < 86_400_000) return `${hours}h ${minutes % 60}m`;
	const days = Math.floor(delta / 86_400_000);
	return `${days}d ${hours % 24}h`;
}

/** A reset in local time; a session window shows only the clock, longer windows add the date. */
export function formatResetClock(resetsAt: Date | null, windowSeconds: number | undefined, timeZone?: string): string | undefined {
	if (!resetsAt || !Number.isFinite(resetsAt.getTime())) return undefined;
	const clockOnly = typeof windowSeconds === "number" && windowSeconds > 0 && windowSeconds < 86_400;
	const options: Intl.DateTimeFormatOptions = clockOnly
		? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }
		: { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
	return new Intl.DateTimeFormat("en-US", timeZone ? { ...options, timeZone } : options).format(resetsAt);
}

/** How old a fetched plan is, with the same coarse units as the countdown. */
export function formatAge(updatedAt: Date | undefined, now: Date): string | undefined {
	if (!updatedAt) return undefined;
	const delta = now.getTime() - updatedAt.getTime();
	if (!Number.isFinite(delta) || delta < 10_000) return "just now";
	if (delta < 60_000) return `${Math.floor(delta / 1000)}s ago`;
	if (delta < 3_600_000) return `${Math.floor(delta / 60_000)}m ago`;
	return `${Math.floor(delta / 3_600_000)}h ago`;
}

/** The compact footer line: a status prefix and the three window percentages. */
export function footerSegments(plan: CodingPlan): FooterSegment[] {
	const segments: FooterSegment[] = [];
	if (plan.status === "past_due") segments.push({ text: "! ", token: "warning" });
	if (plan.status === "pending_payment") segments.push({ text: "! ", token: "error" });

	const windows: Array<{ label: string; window: PlanWindow | undefined }> = [
		{ label: "5h ", window: plan.session },
		{ label: "wk ", window: plan.week },
		{ label: "mo ", window: plan.month },
	];
	for (const [index, { label, window }] of windows.entries()) {
		if (index > 0) segments.push({ text: " · ", token: "dim" });
		segments.push({ text: label, token: "dim" });
		if (!window || window.resetsAt === null) {
			// U+00A0, not ASCII spaces: Pi's footer sanitizer collapses runs of plain spaces.
			segments.push({ text: "\u00A0\u00A0\u00A0-", token: "dim" });
			continue;
		}
		const severity = severityOf(window.usedPercent);
		const token: FooterToken = severity === "danger" ? "error" : severity === "warning" ? "warning" : "text";
		segments.push({ text: `${formatPercent(window.usedPercent, 0).padStart(3, "\u00A0")}%`, token });
	}
	return segments;
}

export function renderFooter(plan: CodingPlan, style: FooterStyle): string {
	return footerSegments(plan)
		.map((segment) => style.fg(segment.token, segment.text))
		.join("");
}

interface Cell {
	text: string;
	token?: PanelToken;
	bold?: boolean;
}

/** Cuts text to a visible-column budget, marking the loss with an ellipsis. */
function truncateText(text: string, max: number, width: (value: string) => number): string {
	if (width(text) <= max) return text;
	if (max <= 0) return "";
	let out = "";
	for (const character of text) {
		if (width(`${out}${character}…`) > max) break;
		out += character;
	}
	return `${out}…`;
}

/** Keeps the cells that fit and truncates the one that does not, so the right border always survives. */
function fitCells(cells: Cell[], max: number, width: (value: string) => number): Cell[] {
	const fitted: Cell[] = [];
	let used = 0;
	for (const cell of cells) {
		const cellWidth = width(cell.text);
		if (used + cellWidth <= max) {
			fitted.push(cell);
			used += cellWidth;
			continue;
		}
		const remaining = max - used;
		if (remaining > 0) fitted.push({ ...cell, text: truncateText(cell.text, remaining, width) });
		break;
	}
	return fitted;
}

function renderCells(cells: Cell[], inner: number, style: PanelStyle): string {
	const fitted = fitCells(cells, inner, style.width);
	let body = "";
	for (const cell of fitted) {
		let value = cell.text;
		if (cell.token) value = style.fg(cell.token, value);
		if (cell.bold) value = style.bold(value);
		body += value;
	}
	const plain = fitted.map((cell) => cell.text).join("");
	const padding = Math.max(0, inner - style.width(plain));
	return `${style.fg("border", "│")}${body}${" ".repeat(padding)}${style.fg("border", "│")}`;
}

function blankRow(inner: number, style: PanelStyle): string {
	return style.fg("border", `│${" ".repeat(inner)}│`);
}

/** One content row with a leading and trailing space around a single styled text. */
function textRow(text: string, token: PanelToken, inner: number, style: PanelStyle): string {
	const body = truncateText(text, Math.max(0, inner - 2), style.width);
	return renderCells([{ text: " " }, { text: body, token }, { text: " " }], inner, style);
}

/** The card body: title, plan details, three window rows, refresh state and the key hint. */
export function renderPlanPanel(view: PlanView, width: number, now: Date, style: PanelStyle): string[] {
	if (width < 3) return [];
	const inner = Math.max(1, width - 2);
	const lines: string[] = [];

	const titleBudget = inner - 3;
	if (titleBudget < 0) {
		lines.push(style.fg("border", `╭${"─".repeat(Math.max(0, width - 2))}╮`));
	} else {
		const title = truncateText("Nodion coding plan", titleBudget, style.width);
		const dashes = Math.max(0, titleBudget - style.width(title));
		lines.push(
			`${style.fg("border", "╭─ ")}${style.bold(style.fg("accent", title))}${style.fg("border", ` ${"─".repeat(dashes)}╮`)}`,
		);
	}

	const plan = view.plan;
	if (plan) {
		const statusToken: PanelToken =
			plan.status === "active"
				? "success"
				: plan.status === "canceling"
					? "warning"
					: plan.status === "past_due" || plan.status === "pending_payment"
						? "error"
						: "dim";
		const overage: Cell[] = plan.walletOverage
			? [
					{ text: " · ", token: "dim" },
					{ text: "wallet overage on", token: "warning" },
				]
			: [];
		const fixed = 1 + 3 + style.width(plan.status) + overage.reduce((sum, cell) => sum + style.width(cell.text), 0) + 1;
		const nameBudget = Math.max(0, inner - fixed);
		const name = truncateText(plan.planName, nameBudget, style.width);
		lines.push(
			renderCells(
				[
					{ text: " " },
					{ text: name, token: "text", bold: true },
					{ text: " · ", token: "dim" },
					{ text: plan.status, token: statusToken },
					...overage,
					{ text: " " },
				],
				inner,
				style,
			),
		);
		lines.push(blankRow(inner, style));
	}

	const windows: Array<{ label: string; window: PlanWindow | undefined; session: boolean }> = [
		{ label: "5h", window: plan?.session, session: true },
		{ label: "week", window: plan?.week, session: false },
		{ label: "month", window: plan?.month, session: false },
	];
	for (const { label, window, session } of windows) {
		const idle = !window || window.resetsAt === null;
		const severity = window ? severityOf(window.usedPercent) : "normal";
		const valueToken: PanelToken = idle
			? "dim"
			: severity === "danger"
				? "error"
				: severity === "warning"
					? "warning"
					: "text";
		const percent = idle ? "-" : `${formatPercent(window.usedPercent, 1)}%`;

		const cells: Cell[] = [
			{ text: " " },
			{ text: `${label.padEnd(5)} `, token: "dim" },
			{ text: `${percent.padStart(6)} `, token: valueToken },
		];

		let filled = 0;
		if (window && !idle) {
			const clamped = Math.min(100, Math.max(0, window.usedPercent));
			if (clamped > 0) filled = Math.min(10, Math.max(1, Math.round(clamped / 10)));
		}
		if (inner >= 30) {
			if (filled > 0) cells.push({ text: "█".repeat(filled), token: valueToken });
			cells.push({ text: "░".repeat(10 - filled), token: "dim" });
			cells.push({ text: "  " });
		}

		const used = cells.reduce((sum, cell) => sum + style.width(cell.text), 0);
		const available = inner - used - 1;
		let reset: string | undefined;
		if (window && idle && session) {
			if (available >= style.width("no session running")) reset = "no session running";
		} else if (window && window.resetsAt) {
			const countdown = formatCountdown(window.resetsAt, now);
			if (countdown) {
				const countdownLabel = countdown === "now" ? "now" : `in ${countdown}`;
				if (countdown === "now") {
					if (available >= style.width(countdownLabel)) reset = countdownLabel;
				} else {
					const clock = formatResetClock(window.resetsAt, window.windowSeconds);
					const full = clock ? `${countdownLabel} · ${clock}` : countdownLabel;
					if (clock && available >= style.width(full)) reset = full;
					else if (available >= style.width(countdownLabel)) reset = countdownLabel;
				}
			}
		}

		if (reset !== undefined) cells.push({ text: reset, token: "dim" });
		cells.push({ text: " " });
		lines.push(renderCells(cells, inner, style));
	}

	lines.push(blankRow(inner, style));

	if (plan && view.error) lines.push(textRow(`! ${view.error}`, "error", inner, style));
	if (plan && view.loading) {
		lines.push(textRow("refreshing…", "dim", inner, style));
	} else if (plan && view.updatedAt) {
		lines.push(textRow(`updated ${formatAge(view.updatedAt, now) ?? ""}`.trimEnd(), "dim", inner, style));
	}
	if (!plan) {
		if (view.loading) lines.push(textRow("Loading Nodion plan usage…", "dim", inner, style));
		else if (view.error) lines.push(textRow(`! ${view.error}`, "error", inner, style));
		else lines.push(textRow("No plan data yet.", "dim", inner, style));
	}

	lines.push(blankRow(inner, style));
	lines.push(textRow("esc close · r refresh", "dim", inner, style));
	lines.push(style.fg("border", `╰${"─".repeat(inner)}╯`));
	return lines;
}
