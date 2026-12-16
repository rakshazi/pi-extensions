import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";

import { createNotesHooks, type NotesHookMessage } from "./notes-hooks.ts";
import {
	NOTES_ATTACHMENT_HEADING,
	NOTES_ATTACHMENT_MESSAGE_TYPE,
	NOTES_BLOCK_START,
	NOTES_REMINDER_MESSAGE_TYPE,
} from "./notes.ts";

const FIXED_ISO = "2026-12-16T15-30-45-123Z";

function makeRoot(t: { after(fn: () => void): void }): string {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "compaction-notes-hooks-"));
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	return root;
}

function notesPathFor(root: string, timestamp = FIXED_ISO): string {
	const name = `2026-12-16T15-13-53-696Z_hook-session.NOTES_${timestamp}.md`;
	return path.join(root, "sessions", "--project--", name);
}

test("the reminder is injected once in context and persisted once per cycle", (t) => {
	const root = makeRoot(t);
	const warnings: string[] = [];
	const sent: NotesHookMessage[] = [];
	let currentPercent: number | null = 39;
	const ctx = {
		getContextUsage: () => ({ percent: currentPercent }),
		ui: { notify: (message: string) => warnings.push(message) },
	};
	const hooks = createNotesHooks({
		thresholdPercent: 40,
		sessionFile: path.join(root, "sessions", "--project--", "2026-12-16T15-13-53-696Z_hook-session.jsonl"),
		notify: (_ctx, message) => warnings.push(message),
		sendMessage: (message) => sent.push(message),
		now: () => new Date("2026-12-16T15:30:45.123Z"),
	});

	assert.equal(hooks.onContext({ messages: [] as unknown[] }, ctx), undefined);
	assert.equal(fs.existsSync(notesPathFor(root)), false);

	currentPercent = 40;
	const first = hooks.onContext({ messages: [] as unknown[] }, ctx);
	assert.ok(first);
	assert.equal(first.messages.length, 1);
	const message = first.messages[0] as {
		role: string;
		customType: string;
		content: string;
		display: boolean;
		timestamp: number;
	};
	assert.equal(message.role, "custom");
	assert.equal(message.customType, NOTES_REMINDER_MESSAGE_TYPE);
	assert.equal(message.display, false);
	assert.ok(message.content.includes(notesPathFor(root)));
	assert.equal(fs.existsSync(notesPathFor(root)), true);

	hooks.onTurnEnd(ctx);
	assert.equal(sent.length, 1);
	const reminderMessage = sent[0];
	assert.equal(reminderMessage.customType, NOTES_REMINDER_MESSAGE_TYPE);
	assert.equal(reminderMessage.display, false);
	assert.deepEqual(reminderMessage.details, { path: notesPathFor(root) });
	assert.equal(reminderMessage.content, message.content);

	hooks.onTurnEnd(ctx);
	assert.equal(sent.length, 1);

	const persisted = {
		role: "custom",
		customType: reminderMessage.customType,
		content: reminderMessage.content,
		display: reminderMessage.display,
		details: reminderMessage.details,
		timestamp: 1,
	};
	currentPercent = 55;
	assert.equal(hooks.onContext({ messages: [persisted] }, ctx), undefined);

	fs.writeFileSync(notesPathFor(root), "hook notes");
	assert.equal(hooks.onContext({ messages: [persisted] }, ctx), undefined);

	const old = {
		role: "custom",
		customType: NOTES_REMINDER_MESSAGE_TYPE,
		content: "old reminder",
		display: false,
		details: { path: path.join(root, "sessions", "--project--", "2026-12-16T15-13-53-696Z_hook-session.NOTES_old.md") },
		timestamp: 0,
	};
	const filtered = hooks.onContext({ messages: [old, persisted] }, ctx);
	assert.ok(filtered);
	assert.deepEqual(filtered.messages, [persisted]);

	hooks.onCompact({ compactionEntry: { summary: "built-in summary" } }, ctx);
	assert.equal(sent.length, 2);
	const attachmentMessage = sent[1];
	assert.equal(attachmentMessage.customType, NOTES_ATTACHMENT_MESSAGE_TYPE);
	currentPercent = null;
	const persistedAttachment = {
		role: "custom",
		customType: attachmentMessage.customType,
		content: attachmentMessage.content,
		display: attachmentMessage.display,
		details: attachmentMessage.details,
		timestamp: 2,
	};
	const afterCompaction = hooks.onContext({ messages: [persisted, persistedAttachment] }, ctx);
	assert.ok(afterCompaction);
	assert.deepEqual(afterCompaction.messages, [persistedAttachment]);
});

test("attachSummary embeds notes and warns when the notes path becomes unreadable", (t) => {
	const root = makeRoot(t);
	const warnings: string[] = [];
	const ctx = {
		getContextUsage: () => ({ percent: 40 }),
		ui: { notify: (message: string) => warnings.push(message) },
	};
	const hooks = createNotesHooks({
		thresholdPercent: 40,
		sessionFile: path.join(root, "sessions", "--project--", "2026-12-16T15-13-53-696Z_hook-session.jsonl"),
		notify: (_ctx, message) => warnings.push(message),
		sendMessage: () => {},
		now: () => new Date("2026-12-16T15:30:45.123Z"),
	});

	hooks.onTurnEnd(ctx);
	const notesPath = notesPathFor(root);
	assert.equal(fs.existsSync(notesPath), true);
	fs.writeFileSync(notesPath, "hook notes");

	const attached = hooks.attachSummary("round one", ctx);
	assert.ok(attached.startsWith("round one"));
	assert.ok(attached.includes(NOTES_BLOCK_START));
	assert.ok(attached.includes(NOTES_ATTACHMENT_HEADING));
	assert.ok(attached.includes("hook notes"));
	assert.ok(attached.includes(`Source: ${notesPath}`));

	fs.rmSync(notesPath);
	fs.mkdirSync(notesPath);
	const unchanged = hooks.attachSummary("round one", ctx);
	assert.equal(unchanged, "round one");
	assert.ok(warnings.some((warning) => warning.includes("could not read context notes")));
});

test("onCompact persists fresh notes after a built-in summary and resets the cycle", (t) => {
	const root = makeRoot(t);
	const warnings: string[] = [];
	const sent: NotesHookMessage[] = [];
	let clock = new Date("2026-12-16T15:30:45.123Z");
	const ctx = {
		getContextUsage: () => ({ percent: 45 }),
		ui: { notify: (message: string) => warnings.push(message) },
	};
	const hooks = createNotesHooks({
		thresholdPercent: 40,
		sessionFile: path.join(root, "sessions", "--project--", "2026-12-16T15-13-53-696Z_hook-session.jsonl"),
		notify: (_ctx, message) => warnings.push(message),
		sendMessage: (message) => sent.push(message),
		now: () => clock,
	});

	const reminder = hooks.onContext({ messages: [] as unknown[] }, ctx);
	assert.ok(reminder);
	const notesPath = notesPathFor(root);
	fs.writeFileSync(notesPath, "fresh notes");

	hooks.onCompact({ compactionEntry: { summary: "built-in summary" } }, ctx);
	assert.equal(sent.length, 1);
	const message = sent[0];
	assert.equal(message.customType, NOTES_ATTACHMENT_MESSAGE_TYPE);
	assert.equal(message.display, false);
	assert.deepEqual(message.details, { path: notesPath });
	assert.ok(message.content.startsWith(NOTES_BLOCK_START));
	assert.ok(message.content.includes(NOTES_ATTACHMENT_HEADING));
	assert.ok(message.content.includes("fresh notes"));

	clock = new Date(clock.getTime() + 1000);
	const next = hooks.onContext({ messages: [] as unknown[] }, ctx);
	assert.ok(next);
	const nextPath = notesPathFor(root, "2026-12-16T15-30-46-123Z");
	const nextMessage = next.messages[0] as { content: string };
	assert.ok(nextMessage.content.includes(nextPath));
	assert.notEqual(nextPath, notesPath);
	assert.equal(fs.existsSync(nextPath), true);
});

test("onCompact skips the custom message when the summary already embeds the current notes", (t) => {
	const root = makeRoot(t);
	const warnings: string[] = [];
	const sent: NotesHookMessage[] = [];
	const ctx = {
		getContextUsage: () => ({ percent: 45 }),
		ui: { notify: (message: string) => warnings.push(message) },
	};
	const hooks = createNotesHooks({
		thresholdPercent: 40,
		sessionFile: path.join(root, "sessions", "--project--", "2026-12-16T15-13-53-696Z_hook-session.jsonl"),
		notify: (_ctx, message) => warnings.push(message),
		sendMessage: (message) => sent.push(message),
		now: () => new Date("2026-12-16T15:30:45.123Z"),
	});

	const reminder = hooks.onContext({ messages: [] as unknown[] }, ctx);
	assert.ok(reminder);
	fs.writeFileSync(notesPathFor(root), "embedded notes");
	const summary = hooks.attachSummary("existing summary", ctx);
	assert.ok(summary.includes("embedded notes"));

	hooks.onCompact({ compactionEntry: { summary } }, ctx);
	assert.equal(sent.length, 0);
});

test("onCompact propagates a sendMessage error and still resets the cycle", (t) => {
	const root = makeRoot(t);
	const warnings: string[] = [];
	let clock = new Date("2026-12-16T15:30:45.123Z");
	const ctx = {
		getContextUsage: () => ({ percent: 45 }),
		ui: { notify: (message: string) => warnings.push(message) },
	};
	const hooks = createNotesHooks({
		thresholdPercent: 40,
		sessionFile: path.join(root, "sessions", "--project--", "2026-12-16T15-13-53-696Z_hook-session.jsonl"),
		notify: (_ctx, message) => warnings.push(message),
		sendMessage: () => {
			throw new Error("send failed");
		},
		now: () => clock,
	});

	const reminder = hooks.onContext({ messages: [] as unknown[] }, ctx);
	assert.ok(reminder);
	const notesPath = notesPathFor(root);
	fs.writeFileSync(notesPath, "notes");

	assert.throws(
		() => hooks.onCompact({ compactionEntry: { summary: "built-in summary" } }, ctx),
		/send failed/,
	);

	clock = new Date(clock.getTime() + 1000);
	const next = hooks.onContext({ messages: [] as unknown[] }, ctx);
	assert.ok(next);
	const nextPath = notesPathFor(root, "2026-12-16T15-30-46-123Z");
	const nextMessage = next.messages[0] as { content: string };
	assert.ok(nextMessage.content.includes(nextPath));
	assert.notEqual(nextPath, notesPath);
	assert.equal(fs.existsSync(nextPath), true);
});
