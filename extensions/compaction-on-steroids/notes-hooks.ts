import { NotesCycle, NOTES_ATTACHMENT_MESSAGE_TYPE, NOTES_REMINDER_MESSAGE_TYPE } from "./notes.ts";

export interface NotesHookContext {
	getContextUsage(): { percent: number | null } | undefined;
	ui: { notify(message: string, type?: "info" | "warning" | "error"): void };
}

export interface NotesHookMessage {
	customType: string;
	content: string;
	display: boolean;
	details?: unknown;
}

export interface NotesHookOptions {
	thresholdPercent: number;
	sessionFile: string | undefined;
	tempRoot?: string;
	notify(ctx: NotesHookContext, message: string, type: "warning"): void;
	sendMessage(message: NotesHookMessage): void;
	now?: () => Date;
}

export interface NotesHooks {
	onContext<M>(event: { messages: M[] }, ctx: NotesHookContext): { messages: M[] } | undefined;
	onTurnEnd(ctx: NotesHookContext): void;
	attachSummary(summary: string, ctx: NotesHookContext): string;
	onCompact(event: { compactionEntry: { summary: string } }, ctx: NotesHookContext): void;
}

export function createNotesHooks(options: NotesHookOptions): NotesHooks {
	const cycle = new NotesCycle({
		thresholdPercent: options.thresholdPercent,
		sessionFile: options.sessionFile,
		tempRoot: options.tempRoot,
		now: options.now,
	});

	function notifyUnreadable(ctx: NotesHookContext, notesPath: string | undefined, code: string): void {
		options.notify(
			ctx,
			`compaction-on-steroids: could not read context notes at ${notesPath}: ${code}; compaction continues without them.`,
			"warning",
		);
	}

	return {
		onContext<M>(event: { messages: M[] }, ctx: NotesHookContext): { messages: M[] } | undefined {
			const current = cycle.reminder(ctx.getContextUsage()?.percent ?? null);
			const kept: M[] = [];
			let filtered = false;
			let hasCurrent = false;
			for (const message of event.messages) {
				if (
					typeof message === "object" &&
					message !== null &&
					"role" in message &&
					"customType" in message &&
					message.role === "custom" &&
					message.customType === NOTES_REMINDER_MESSAGE_TYPE
				) {
					const details = "details" in message ? message.details : undefined;
					let path: unknown;
					if (typeof details === "object" && details !== null && "path" in details) {
						path = details.path;
					}
					if (!current || path !== current.path) {
						filtered = true;
						continue;
					}
					hasCurrent = true;
				}
				kept.push(message);
			}
			if (!current || hasCurrent) return filtered ? { messages: kept } : undefined;
			const message = {
				role: "custom",
				customType: NOTES_REMINDER_MESSAGE_TYPE,
				content: current.text,
				display: false,
				timestamp: (options.now?.() ?? new Date()).getTime(),
			} as M;
			return { messages: [...kept, message] };
		},

		onTurnEnd(ctx: NotesHookContext): void {
			cycle.reminder(ctx.getContextUsage()?.percent ?? null);
			const pending = cycle.takePendingReminder();
			if (!pending) return;
			try {
				options.sendMessage({
					customType: NOTES_REMINDER_MESSAGE_TYPE,
					content: pending.text,
					display: false,
					details: { path: pending.path },
				});
			} catch (error) {
				cycle.reset();
				throw error;
			}
		},

		attachSummary(summary: string, ctx: NotesHookContext): string {
			const result = cycle.attachSummary(summary);
			if (result.read?.kind === "unreadable") {
				notifyUnreadable(ctx, result.path, result.read.code);
			}
			return result.summary;
		},

		onCompact(event: { compactionEntry: { summary: string } }, ctx: NotesHookContext): void {
			try {
				const attachment = cycle.attachmentFor(event.compactionEntry.summary);
				if (attachment.read?.kind === "unreadable") {
					notifyUnreadable(ctx, attachment.path, attachment.read.code);
				}
				if (attachment.content) {
					options.sendMessage({
						customType: NOTES_ATTACHMENT_MESSAGE_TYPE,
						content: attachment.content,
						display: false,
						details: { path: attachment.path },
					});
				}
			} finally {
				cycle.reset();
			}
		},
	};
}
