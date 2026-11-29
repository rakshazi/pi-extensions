import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { countMarkers, isSubagent, longSleep, type Sleep } from "./guard.ts";

// Long sleeps burn the turn without moving the work; the main context gets told why instead of waiting.

function reasonFor(hit: Sleep): string {
	return `nosleep blocked this bash call: "${hit.snippet}" waits ${hit.seconds}s, past the 30s cap. nothing ran.

a sleep that long is counterproductive. the turn sits idle while the clock runs, your work does not move, and every useful step chained behind the sleep is dragged into the wait with it. when nothing is left to do until something finishes, end your turn instead: the user sees the result and calls you back when there is news.

was the sleep part of a chain that does real work? run that part on its own now, then finish the turn. waiting on a build or a service? poll it in a bounded loop with short sleeps of 30 seconds or less, or check once and hand back.

if the wait is genuinely required, post this as its OWN assistant message, send it, then re-issue the command next turn:

  i deliberately park my own turn for over 30 seconds because: <reason>

one marker clears one command. the phrase is uncomfortable on purpose; if it makes you flinch, the sleep was probably not needed.`;
}

// Diagnostics must never turn a fail-open catch into a fail-closed throw.
function note(ctx: { ui: { notify: (message: string, type?: "info" | "warning" | "error") => void } }, message: string): void {
	try {
		ctx.ui.notify(message, "warning");
	} catch {
		/* no UI, no problem */
	}
}

export default function nosleep(pi: ExtensionAPI): void {
	let markerCurrent = 0;
	let markerBaseline = 0;
	let seen = false;

	// Scout the transcript for bypass markers before every LLM call; markers from before this session are history.
	pi.on("context", async (event) => {
		try {
			markerCurrent = countMarkers(Array.isArray(event.messages) ? event.messages : []);
			if (!seen) {
				seen = true;
				markerBaseline = markerCurrent;
			}
		} catch {
			/* fail silent */
		}
	});

	pi.on("tool_call", async (event, ctx) => {
		try {
			if (event.toolName !== "bash") return;
			const input: unknown = event.input;
			if (!input || typeof input !== "object" || !("command" in input)) return;
			const command = input.command;
			if (typeof command !== "string" || !command) return;
			if (isSubagent(ctx.sessionManager.getHeader(), ctx.sessionManager.getSessionFile())) return;

			const hit = longSleep(command);
			if (!hit) return;
			if (markerCurrent > markerBaseline) {
				markerBaseline = markerCurrent; // earned marker: consume it, allow this one call
				return;
			}
			markerBaseline = markerCurrent;
			return { block: true, reason: reasonFor(hit) };
		} catch (err) {
			note(ctx, `nosleep failed open (command allowed): ${err instanceof Error ? err.message : String(err)}`);
			return undefined;
		}
	});
}
