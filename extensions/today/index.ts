import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { ENTRY, plan, stamp } from "./date.ts";

export default function today(pi: ExtensionAPI, clock: () => Date = () => new Date()): void {
	pi.on("before_agent_start", (event, ctx) => {
		const next = plan(ctx.sessionManager.getBranch(), stamp(clock()), true);
		if (next.write) pi.appendEntry(ENTRY, next.write);
		const block = `<date>\nCurrent date: ${next.anchor}. It was set when this context started; a later date-change note in the conversation overrides it.\n</date>`;
		return {
			systemPrompt: event.systemPrompt ? `${event.systemPrompt}\n\n${block}` : block,
			...(next.note ? { message: { customType: ENTRY, content: next.note, display: true } } : {}),
		};
	});

	// a run that crosses midnight learns the new date from its next tool result
	pi.on("tool_result", (event, ctx) => {
		const next = plan(ctx.sessionManager.getBranch(), stamp(clock()), false);
		if (!next.note || !next.write) return;
		pi.appendEntry(ENTRY, next.write);
		return {
			content: [...event.content, { type: "text" as const, text: next.note }],
			// Pi drops structuredContent from the result unless it comes back with the content
			...(event.structuredContent === undefined ? {} : { structuredContent: event.structuredContent }),
		};
	});
}
