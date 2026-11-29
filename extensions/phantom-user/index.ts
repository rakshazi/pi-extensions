import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { branchMessages, phantomAt, withoutUserQuotes } from "./guard.ts";

// A model that replays its own reasoning learns to open a turn by quoting the user, then invents the quote.

export default function phantomUser(pi: ExtensionAPI): void {
	// Keep user-quoting reasoning out of every request, so one invented quote cannot seed the next.
	pi.on("context", async (event) => {
		try {
			const messages = withoutUserQuotes(event.messages);
			return messages === event.messages ? undefined : { messages: messages as typeof event.messages };
		} catch {
			return undefined; // fail open: the request goes out untouched
		}
	});

	// The branch is what was really said, whatever other handlers added to the request.
	pi.on("turn_end", async (event, ctx) => {
		try {
			const messages = branchMessages(ctx.sessionManager.getBranch(), event.messageEntryId);
			const quote = phantomAt(messages, messages.length - 1);
			if (!quote) return;
			ctx.ui.notify(
				`phantom-user: the model answered a user message nobody sent.\n${quote}\nCheck what it did this turn. That reasoning stays out of later requests.`,
				"warning",
			);
		} catch {
			/* no UI, no problem */
		}
	});
}
