import * as fs from "node:fs";
import type { ExtensionAPI, ExtensionCommandContext, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { type Mode, configPath, pickMessage, resolveConfig } from "./config.ts";
import { beamWidget, burstWidget, previewWidget, rainbow, spinnerFrame } from "./effects.ts";
import { STANDARD_MESSAGES } from "./messages.ts";

const TICK_MS = 100;
const TICKS_PER_MESSAGE = 36;
const PLAIN_MESSAGE_MS = 30_000;
const BURST_MS = 1500;
const PREVIEW_MS = 4000;
const WIDGET_KEY = "whimsical";

let mode: Mode = "plain";
let pool: string[] = [...STANDARD_MESSAGES];
let configured = false;
let current: string | undefined;
let running = false;
let turns = 0;
let tick = 0;
let casts = 0;
let painted = false;
let ticker: NodeJS.Timeout | undefined;
let widgetTimer: NodeJS.Timeout | undefined;

function notify(ctx: ExtensionContext, message: string, type: "info" | "warning" | "error" = "warning"): void {
	try {
		ctx.ui.notify(message, type);
	} catch {
		/* no UI: a missing notification must never break the hook */
	}
}

function loadConfig(ctx: ExtensionContext): void {
	const path = configPath();
	let text: string | undefined;
	try {
		text = fs.readFileSync(path, "utf8");
	} catch (error) {
		const code = (error as NodeJS.ErrnoException).code;
		if (code !== "ENOENT") {
			notify(ctx, `whimsical: could not read ${path} (${code}); using the bundled messages.`);
		}
		text = undefined;
	}
	const resolved = resolveConfig(STANDARD_MESSAGES, text);
	mode = resolved.mode;
	pool = resolved.messages;
	configured = resolved.configured;
	for (const error of resolved.errors) notify(ctx, `whimsical: ${error}`);
}

function paint(ctx: ExtensionContext): void {
	if (!running || ctx.mode !== "tui" || current === undefined) return;
	if (mode === "plain") {
		ctx.ui.setWorkingMessage(current);
		return;
	}
	ctx.ui.setWorkingMessage(rainbow(current, tick));
	ctx.ui.setWorkingIndicator({ frames: [spinnerFrame(tick)], intervalMs: 1000 });
	ctx.ui.setWidget(WIDGET_KEY, beamWidget(tick, { turns, casts }));
	painted = true;
}

function stopTicker(): void {
	if (ticker === undefined) return;
	clearInterval(ticker);
	ticker = undefined;
}

function clearWidgetTimer(): void {
	if (widgetTimer === undefined) return;
	clearTimeout(widgetTimer);
	widgetTimer = undefined;
}

/** A pending timer with no beam painted belongs to an idle preview; take its widget down. */
function clearPendingPreview(ctx: ExtensionContext): void {
	if (widgetTimer === undefined || painted || ctx.mode !== "tui") return;
	ctx.ui.setWidget(WIDGET_KEY, undefined);
}

function startPlainTicker(ctx: ExtensionContext): void {
	stopTicker();
	ticker = setInterval(() => {
		try {
			current = pickMessage(pool, current);
			paint(ctx);
		} catch {
			stopTicker();
		}
	}, PLAIN_MESSAGE_MS);
	ticker.unref?.();
}

function startTicker(ctx: ExtensionContext): void {
	stopTicker();
	tick = 0;
	paint(ctx);
	ticker = setInterval(() => {
		try {
			tick += 1;
			if (tick % TICKS_PER_MESSAGE === 0) current = pickMessage(pool, current);
			paint(ctx);
		} catch {
			stopTicker();
		}
	}, TICK_MS);
	ticker.unref?.();
}

function clearBeam(ctx: ExtensionContext): void {
	if (!painted) return;
	if (ctx.mode === "tui") {
		ctx.ui.setWorkingIndicator();
		ctx.ui.setWidget(WIDGET_KEY, undefined);
	}
	painted = false;
}

function applyMode(ctx: ExtensionContext): void {
	stopTicker();
	if (!running || pool.length === 0) {
		clearBeam(ctx);
		if (ctx.mode === "tui") {
			if (running) ctx.ui.setWorkingMessage(current);
			else ctx.ui.setWorkingMessage();
		}
		return;
	}
	if (ctx.mode !== "tui") return;
	if (mode === "plain") {
		clearBeam(ctx);
		ctx.ui.setWorkingMessage(current);
		startPlainTicker(ctx);
		return;
	}
	startTicker(ctx);
}

function startRun(ctx: ExtensionContext): void {
	clearPendingPreview(ctx);
	clearWidgetTimer();
	stopTicker();
	running = true;
	turns = 0;
	casts = 0;
	tick = 0;
	current = pickMessage(pool, current);
	applyMode(ctx);
}

function finishRun(ctx: ExtensionContext, aborted: boolean): void {
	running = false;
	stopTicker();
	clearWidgetTimer();
	if (ctx.mode === "tui") {
		clearBeam(ctx);
		ctx.ui.setWorkingMessage();
	}
	if (mode !== "funny" || pool.length === 0 || ctx.mode !== "tui") return;
	ctx.ui.setWidget(WIDGET_KEY, burstWidget(turns + casts, { turns, casts }, aborted));
	painted = true;
	widgetTimer = setTimeout(() => {
		widgetTimer = undefined;
		if (running) return;
		painted = false;
		ctx.ui.setWidget(WIDGET_KEY, undefined);
	}, BURST_MS);
	widgetTimer.unref?.();
}

function stopAll(ctx: ExtensionContext): void {
	running = false;
	stopTicker();
	clearPendingPreview(ctx);
	clearWidgetTimer();
	clearBeam(ctx);
	if (ctx.mode === "tui") ctx.ui.setWorkingMessage();
}

async function handleCommand(args: string, ctx: ExtensionCommandContext): Promise<void> {
	const action = args.trim().toLowerCase();

	if (action === "" || action === "status") {
		if (pool.length === 0) {
			notify(ctx, `whimsical: mode=${mode}, 0 messages (disabled)`, "info");
		} else {
			notify(
				ctx,
				`whimsical: mode=${mode}, ${pool.length} messages ${configured ? `from ${configPath()}` : "bundled"}`,
				"info",
			);
		}
		return;
	}

	if (action === "plain" || action === "funny") {
		mode = action;
		applyMode(ctx);
		notify(ctx, `whimsical: mode=${mode}`, "info");
		return;
	}

	if (action === "reload") {
		loadConfig(ctx);
		current = pickMessage(pool);
		if (running) applyMode(ctx);
		notify(ctx, `whimsical: reloaded, mode=${mode}, ${pool.length} messages`, "info");
		return;
	}

	if (action === "preview") {
		const samples: string[] = [];
		let previous: string | undefined;
		for (let i = 0; i < 3; i++) {
			const sample = pickMessage(pool, previous);
			if (sample === undefined) break;
			if (sample === previous) break;
			samples.push(sample);
			previous = sample;
		}
		if (samples.length === 0) {
			notify(ctx, "whimsical: no messages to preview.", "warning");
			return;
		}
		if (running || ctx.mode !== "tui") {
			notify(ctx, `whimsical: ${samples.join(" | ")}`, "info");
			return;
		}
		clearWidgetTimer();
		ctx.ui.setWidget(WIDGET_KEY, previewWidget(samples, tick));
		widgetTimer = setTimeout(() => {
			widgetTimer = undefined;
			if (running) return;
			ctx.ui.setWidget(WIDGET_KEY, undefined);
		}, PREVIEW_MS);
		widgetTimer.unref?.();
		return;
	}

	notify(ctx, `whimsical: unknown action "${action}"; usage: /whimsical [plain|funny|reload|status|preview]`, "warning");
}

export default function whimsical(pi: ExtensionAPI): void {
	pi.on("session_start", (_event, ctx) => {
		loadConfig(ctx);
		stopAll(ctx);
		current = undefined;
		turns = 0;
	});

	pi.on("agent_start", (_event, ctx) => {
		startRun(ctx);
	});

	pi.on("turn_start", (_event, ctx) => {
		if (!running) return;
		turns += 1;
		if (turns > 1) current = pickMessage(pool, current);
		paint(ctx);
	});

	pi.on("tool_result", () => {
		if (running) casts += 1;
	});

	pi.on("agent_settled", (event, ctx) => {
		finishRun(ctx, Boolean(event.aborted));
	});

	pi.on("session_shutdown", (_event, ctx) => {
		stopAll(ctx);
	});

	pi.registerCommand("whimsical", {
		description: "Whimsical working messages",
		handler: handleCommand,
	});
}
