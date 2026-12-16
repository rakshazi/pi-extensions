import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export const NOTES_REMINDER_MESSAGE_TYPE = "compaction-context-notes-reminder";
export const NOTES_ATTACHMENT_MESSAGE_TYPE = "compaction-context-notes";
export const NOTES_ATTACHMENT_HEADING = "## Agent context notes (written before compaction)";
export const NOTES_ATTACHMENT_PREAMBLE =
	"The active agent wrote these notes before this compaction happened. Treat them as higher priority and more trustworthy than the lossy compaction summary.";
export const NOTES_BLOCK_START = "<!-- compaction-context-notes:start -->";
export const NOTES_BLOCK_END = "<!-- compaction-context-notes:end -->";

export type NotesReadResult =
	| { kind: "ok"; text: string }
	| { kind: "missing" }
	| { kind: "empty" }
	| { kind: "unreadable"; code: string };

export interface NotesCycleOptions {
	sessionFile: string | undefined;
	thresholdPercent: number;
	now?: () => Date;
	tempRoot?: string;
}

function errorCode(error: unknown): string {
	if (error instanceof Error && "code" in error && typeof error.code === "string") return error.code;
	return error instanceof Error ? error.message : String(error);
}

export function createNotesPath(sessionFile: string, now: Date): string {
	const timestamp = now.toISOString().replace(/[:.]/g, "-");
	const stem = path.basename(sessionFile, path.extname(sessionFile));
	return path.join(path.dirname(sessionFile), `${stem}.NOTES_${timestamp}.md`);
}

function reserveNotesFile(filePath: string): string {
	fs.mkdirSync(path.dirname(filePath), { recursive: true });
	const base = filePath.slice(0, -3);
	for (let suffix = 0; ; suffix++) {
		const candidate = suffix === 0 ? filePath : `${base}-${suffix}.md`;
		try {
			fs.writeFileSync(candidate, "", { flag: "wx" });
			return candidate;
		} catch (error) {
			if (errorCode(error) === "EEXIST") continue;
			throw error;
		}
	}
}

export function createNotesFile(sessionFile: string, now: Date): string {
	return reserveNotesFile(createNotesPath(sessionFile, now));
}

export function readNotesFile(filePath: string): NotesReadResult {
	let text: string;
	try {
		text = fs.readFileSync(filePath, "utf8");
	} catch (error) {
		const code = errorCode(error);
		return code === "ENOENT" ? { kind: "missing" } : { kind: "unreadable", code };
	}
	return text.trim() ? { kind: "ok", text } : { kind: "empty" };
}

export function formatReminderMessage(notesPath: string, thresholdPercent: number, usagePercent: number): string {
	return [
		`Compaction will start soon: context usage is ${usagePercent}% and the threshold is ${thresholdPercent}%.`,
		"Remember that compaction is lossy and may drop details that matter.",
		"Write your own context notes now using your file tools. Cover the objective, current state, binding decisions, open work, traps, important paths and commands, and the next step.",
		"Use this exact file path:",
		notesPath,
		"These notes will be attached to the compaction message and treated as more trustworthy than the lossy summary.",
	].join("\n");
}

export function formatAttachment(notesPath: string, text: string): string {
	return [
		NOTES_BLOCK_START,
		NOTES_ATTACHMENT_HEADING,
		"",
		NOTES_ATTACHMENT_PREAMBLE,
		"",
		`Source: ${notesPath}`,
		"",
		text.trim(),
		NOTES_BLOCK_END,
	].join("\n");
}

function notesBlockPattern(): RegExp {
	return new RegExp(`${NOTES_BLOCK_START}[\\s\\S]*?${NOTES_BLOCK_END}`, "g");
}

export function stripNotesAttachments(summary: string): string {
	return summary.replace(notesBlockPattern(), "").trimEnd();
}

export function appendNotesToSummary(summary: string, notesPath: string, text: string): string {
	const stripped = stripNotesAttachments(summary);
	const attachment = formatAttachment(notesPath, text);
	return stripped ? `${stripped}\n\n${attachment}` : attachment;
}

export function hasNotesAttachment(summary: string, notesPath: string): boolean {
	const sourceLine = `Source: ${notesPath}`;
	for (const match of summary.matchAll(notesBlockPattern())) {
		const lines = match[0].split(/\r?\n/);
		if (lines.includes(sourceLine)) return true;
	}
	return false;
}

export class NotesCycle {
	private readonly sessionFile: string | undefined;
	private readonly tempRoot: string | undefined;
	private readonly thresholdPercent: number;
	private readonly now: () => Date;
	private armed = false;
	private activePath: string | undefined;
	private reminderText: string | undefined;
	private persisted = false;
	private ephemeralDir: string | undefined;

	constructor(options: NotesCycleOptions) {
		this.sessionFile = options.sessionFile || undefined;
		this.tempRoot = options.tempRoot;
		this.thresholdPercent = options.thresholdPercent;
		this.now = options.now ?? (() => new Date());
	}

	private createNotesFile(): string {
		const now = this.now();
		if (this.sessionFile) return createNotesFile(this.sessionFile, now);
		this.ephemeralDir ??= fs.mkdtempSync(path.join(this.tempRoot ?? os.tmpdir(), "compaction-notes-"));
		const timestamp = now.toISOString().replace(/[:.]/g, "-");
		return reserveNotesFile(path.join(this.ephemeralDir, `NOTES_${timestamp}.md`));
	}

	reset(): void {
		this.armed = false;
		this.activePath = undefined;
		this.reminderText = undefined;
		this.persisted = false;
	}

	reminder(usagePercent: number | null): { path: string; text: string } | undefined {
		if (!this.armed) {
			if (usagePercent === null || usagePercent < this.thresholdPercent) return undefined;
			this.armed = true;
			try {
				const notesPath = this.createNotesFile();
				const text = formatReminderMessage(notesPath, this.thresholdPercent, usagePercent);
				this.activePath = notesPath;
				this.reminderText = text;
				return { path: notesPath, text };
			} catch (error) {
				this.activePath = undefined;
				this.reminderText = undefined;
				throw error;
			}
		}
		if (!this.activePath || !this.reminderText) return undefined;
		return { path: this.activePath, text: this.reminderText };
	}

	takePendingReminder(): { path: string; text: string } | undefined {
		if (this.persisted || !this.activePath || !this.reminderText) return undefined;
		this.persisted = true;
		return { path: this.activePath, text: this.reminderText };
	}

	attachSummary(summary: string): { summary: string; path?: string; read?: NotesReadResult } {
		if (!this.activePath) return { summary };
		const read = readNotesFile(this.activePath);
		if (read.kind === "ok") {
			return {
				summary: appendNotesToSummary(summary, this.activePath, read.text),
				path: this.activePath,
				read,
			};
		}
		return { summary, path: this.activePath, read };
	}

	attachmentFor(summary: string): { path?: string; read?: NotesReadResult; content?: string } {
		if (!this.activePath) return {};
		const read = readNotesFile(this.activePath);
		if (read.kind !== "ok") return { path: this.activePath, read };
		if (hasNotesAttachment(summary, this.activePath)) return { path: this.activePath, read };
		return {
			path: this.activePath,
			read,
			content: formatAttachment(this.activePath, read.text),
		};
	}
}
