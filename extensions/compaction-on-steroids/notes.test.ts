import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";

import {
	createNotesFile,
	createNotesPath,
	formatAttachment,
	hasNotesAttachment,
	NOTES_ATTACHMENT_HEADING,
	NOTES_ATTACHMENT_PREAMBLE,
	NOTES_BLOCK_END,
	NOTES_BLOCK_START,
	NotesCycle,
	readNotesFile,
} from "./notes.ts";

const FIXED_ISO = "2026-12-16T15-30-45-123Z";

function makeRoot(t: { after(fn: () => void): void }): string {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "compaction-notes-"));
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	return root;
}

test("createNotesPath formats the timestamp and rejects unsafe session ids", () => {
	const agentDir = path.join("/tmp", "agent");
	const notesPath = createNotesPath(agentDir, "session-1", new Date("2026-12-16T15:30:45.123Z"));
	assert.equal(notesPath, path.join(agentDir, "sessions", "session-1", `NOTES_${FIXED_ISO}.md`));
	for (const sessionId of ["", ".", "..", "a/b", "a\\b"]) {
		assert.throws(() => createNotesPath(agentDir, sessionId, new Date("2026-12-16T15:30:45.123Z")), /invalid session id for context notes/);
	}
});

test("createNotesFile creates parent directories and avoids name collisions", (t) => {
	const root = makeRoot(t);
	const first = createNotesFile(root, "session-1", new Date("2026-12-16T15:30:45.123Z"));
	const expected = path.join(root, "sessions", "session-1", `NOTES_${FIXED_ISO}.md`);
	assert.equal(first, expected);
	assert.equal(fs.existsSync(first), true);
	assert.equal(fs.readFileSync(first, "utf8"), "");
	const second = createNotesFile(root, "session-1", new Date("2026-12-16T15:30:45.123Z"));
	assert.equal(second, path.join(root, "sessions", "session-1", `NOTES_${FIXED_ISO}-1.md`));
	assert.equal(fs.existsSync(second), true);
	assert.equal(fs.readFileSync(second, "utf8"), "");
});

test("a notes cycle reminds through the cycle and attaches fresh notes", (t) => {
	const root = makeRoot(t);
	let current = new Date("2026-12-16T15:30:45.123Z");
	const cycle = new NotesCycle({
		agentDir: root,
		sessionId: "session-1",
		thresholdPercent: 40,
		now: () => current,
	});

	assert.equal(cycle.reminder(39), undefined);
	assert.equal(fs.existsSync(path.join(root, "sessions")), false);

	const reminder = cycle.reminder(40);
	assert.ok(reminder);
	assert.equal(path.dirname(reminder.path), path.join(root, "sessions", "session-1"));
	assert.equal(path.basename(reminder.path), `NOTES_${FIXED_ISO}.md`);
	assert.equal(fs.existsSync(reminder.path), true);
	assert.equal(fs.readFileSync(reminder.path, "utf8"), "");
	assert.ok(reminder.text.includes(reminder.path));
	assert.ok(reminder.text.split("\n").includes(reminder.path));
	assert.ok(reminder.text.includes("Compaction will start soon"));
	assert.ok(reminder.text.includes("compaction is lossy"));
	assert.ok(reminder.text.includes("Write your own context notes now"));
	assert.ok(reminder.text.includes("40"));
	assert.ok(reminder.text.includes("40%") || reminder.text.includes(" 40%"));

	const repeated = cycle.reminder(55);
	assert.deepEqual(repeated, reminder);
	assert.equal(fs.readFileSync(reminder.path, "utf8"), "");
	assert.deepEqual(cycle.takePendingReminder(), reminder);
	assert.equal(cycle.takePendingReminder(), undefined);

	fs.writeFileSync(reminder.path, "keep this decision");
	assert.deepEqual(cycle.reminder(55), reminder);

	const attached = cycle.attachSummary("existing summary");
	assert.equal(attached.path, reminder.path);
	assert.ok(attached.summary.includes("existing summary"));
	assert.ok(attached.summary.includes(NOTES_BLOCK_START));
	assert.ok(attached.summary.includes(NOTES_BLOCK_END));
	assert.ok(attached.summary.includes(NOTES_ATTACHMENT_HEADING));
	assert.ok(attached.summary.includes(NOTES_ATTACHMENT_PREAMBLE));
	assert.ok(attached.summary.includes(`Source: ${reminder.path}`));
	assert.ok(attached.summary.includes("keep this decision"));

	const oldPath = path.join(root, "sessions", "session-1", "NOTES_old.md");
	const withOldBlock = `kept before\n\n${formatAttachment(oldPath, "stale note")}\n\nkept after`;
	const refreshed = cycle.attachSummary(withOldBlock).summary;
	assert.ok(refreshed.includes("kept before"));
	assert.ok(refreshed.includes("kept after"));
	assert.ok(hasNotesAttachment(refreshed, reminder.path));
	assert.equal(refreshed.includes("NOTES_old.md"), false);
	assert.equal(refreshed.includes("stale note"), false);
	assert.equal(refreshed.split(NOTES_BLOCK_START).length - 1, 1);

	assert.equal(cycle.attachmentFor(attached.summary).content, undefined);
	const builtIn = cycle.attachmentFor("built-in summary");
	assert.ok(builtIn.content?.startsWith(NOTES_BLOCK_START));
	assert.ok(builtIn.content?.includes("keep this decision"));

	const otherBlock = formatAttachment("/tmp/NOTES_other.md", "other");
	assert.equal(hasNotesAttachment(otherBlock, reminder.path), false);
	assert.equal(hasNotesAttachment(attached.summary, reminder.path), true);

	cycle.reset();
	current = new Date(current.getTime() + 1000);
	const next = cycle.reminder(45);
	assert.ok(next);
	assert.notEqual(next.path, reminder.path);
	assert.equal(path.basename(next.path), "NOTES_2026-12-16T15-30-46-123Z.md");
	assert.deepEqual(cycle.takePendingReminder(), next);
});

test("empty, missing and unreadable notes leave compaction unchanged", (t) => {
	const root = makeRoot(t);
	const emptyCycle = new NotesCycle({
		agentDir: root,
		sessionId: "session-empty",
		thresholdPercent: 40,
		now: () => new Date("2026-12-16T15:30:45.123Z"),
	});
	const emptyReminder = emptyCycle.reminder(50);
	assert.ok(emptyReminder);
	const emptyAttach = emptyCycle.attachSummary("plain");
	assert.equal(emptyAttach.summary, "plain");
	assert.equal(emptyAttach.path, emptyReminder.path);
	assert.deepEqual(emptyAttach.read, { kind: "empty" });
	const emptyFor = emptyCycle.attachmentFor("plain");
	assert.deepEqual(emptyFor.read, { kind: "empty" });
	assert.equal(emptyFor.content, undefined);

	const missingCycle = new NotesCycle({
		agentDir: root,
		sessionId: "session-missing",
		thresholdPercent: 40,
		now: () => new Date("2026-12-16T15:30:45.123Z"),
	});
	const missingReminder = missingCycle.reminder(50);
	assert.ok(missingReminder);
	fs.rmSync(missingReminder.path);
	const missingAttach = missingCycle.attachSummary("plain");
	assert.equal(missingAttach.summary, "plain");
	assert.equal(missingAttach.path, missingReminder.path);
	assert.deepEqual(missingAttach.read, { kind: "missing" });
	const missingFor = missingCycle.attachmentFor("plain");
	assert.deepEqual(missingFor.read, { kind: "missing" });
	assert.equal(missingFor.content, undefined);

	const freshCycle = new NotesCycle({
		agentDir: root,
		sessionId: "session-fresh",
		thresholdPercent: 40,
		now: () => new Date("2026-12-16T15:30:45.123Z"),
	});
	const freshAttach = freshCycle.attachSummary("plain");
	assert.equal(freshAttach.summary, "plain");
	assert.equal(freshAttach.path, undefined);
	assert.equal(freshAttach.read, undefined);

	const directory = path.join(root, "notes-directory");
	fs.mkdirSync(directory);
	const directoryRead = readNotesFile(directory);
	assert.equal(directoryRead.kind, "unreadable");
});

test("a notes file creation failure arms the cycle without a path", (t) => {
	const root = makeRoot(t);
	const blocked = path.join(root, "blocked");
	fs.writeFileSync(blocked, "x");
	const cycle = new NotesCycle({
		agentDir: path.join(blocked, "agent"),
		sessionId: "session-1",
		thresholdPercent: 40,
		now: () => new Date("2026-12-16T15:30:45.123Z"),
	});
	assert.throws(() => cycle.reminder(50));
	assert.equal(cycle.reminder(50), undefined);
	assert.equal(cycle.takePendingReminder(), undefined);
});
