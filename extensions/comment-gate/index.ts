import { isToolCallEventType, type ExtensionAPI } from "@earendil-works/pi-coding-agent";

// Comment size gate: denies multi-line and >120-char comment runs from landing in source files.

const MAXLEN = 120; // comment line width cap (any form)
const MAXDOC = 7; // python docstring line cap before it becomes an essay
const SCOPED = /\.(go|rs|ts|tsx|py|cpp)$/;
const SKIP_FILE = [
	/(?:^|\/)node_modules\//,
	/(?:^|\/)vendor\//,
	/(?:^|\/)mocks\//,
	/(?:^|\/)automock\//,
	/\.pb\.go$/,
	/(?:^|\/)docs\/docs\.go$/,
	/(?:^|\/)docs\/swagger\./,
	/(?:^|\/)(?:pi-)?extensions\/(?:\.repo\/extensions\/)?comment-gate\/index\.(?:ts|js)$/,
];

type Hit = { kind: "run" | "long" | "doc"; line: number };
type Segment = { path: string; content: string };

// Machine-grammar lines, never prose; exempt from run and width. C-family and Python variants.
function isDirectiveLine(t: string, py: boolean): boolean {
	if (!py) {
		return (
			/^\/\/[a-z]+:/.test(t) ||
			/^\/\/(line|export|cgo|sys)[ \t]/.test(t) ||
			/^\/\/\/[ \t]*</.test(t) ||
			/^\/\/[ \t]*@[A-Za-z]/.test(t)
		);
	}
	if (t.startsWith("#!")) return true;
	return /^#[ \t]*(noqa|nosec|type:|pragma:|fmt:|isort:|pylint:|mypy:|ruff:|flake8|coding[:=]|-\*-)/.test(t);
}

function stripPythonPrefix(p: string): string {
	while (p.length > 3 && /[rRbBuUfF]/.test(p[0])) p = p.slice(1);
	return p;
}

// Returns the first offender ({kind, 1-based line}) or null.
function inspect(text: string, py: boolean): Hit | null {
	const lines = text.split("\n");
	const width = (i: number): Hit | null => (lines[i].length > MAXLEN ? { kind: "long", line: i + 1 } : null);

	let inBlock = false;
	let blockLines = 0;
	let blockStart = 0;
	let run = 0;
	let runStart = 0;
	let inDoc = false;
	let docLines = 0;
	let docStart = 0;
	let qt = "";
	const DQ = '"""';
	const SQ = "'''";

	for (let i = 0; i < lines.length; i++) {
		const raw = lines[i];
		const t = raw.replace(/^\s+/, "");

		if (py) {
			if (inDoc) {
				docLines++;
				const w = width(i);
				if (w) return w;
				if (raw.includes(qt)) {
					inDoc = false;
					if (docLines > MAXDOC) return { kind: "doc", line: docStart };
				}
				continue;
			}
			const p = stripPythonPrefix(t);
			const q = p.startsWith(DQ) ? DQ : p.startsWith(SQ) ? SQ : "";
			if (q) {
				if (p.slice(3).includes(q)) {
					const w = width(i);
					if (w) return w;
					run = 0;
					continue;
				}
				inDoc = true;
				qt = q;
				docLines = 1;
				docStart = i + 1;
				const w = width(i);
				if (w) return w;
				run = 0;
				continue;
			}
			if (t.startsWith("#")) {
				if (isDirectiveLine(t, true)) {
					run = 0;
					continue;
				}
				const w = width(i);
				if (w) return w;
				run++;
				if (run === 1) runStart = i + 1;
				if (run >= 2) return { kind: "run", line: runStart };
			} else {
				run = 0;
			}
			continue;
		}

		if (inBlock) {
			blockLines++;
			const w = width(i);
			if (w) return w;
			if (raw.includes("*/")) {
				inBlock = false;
				if (blockLines > 1) return { kind: "run", line: blockStart };
			}
			continue;
		}
		if (t.startsWith("/*")) {
			if (t.slice(2).includes("*/")) {
				const w = width(i);
				if (w) return w;
				run = 0;
				continue;
			}
			inBlock = true;
			blockLines = 1;
			blockStart = i + 1;
			const w = width(i);
			if (w) return w;
			continue;
		}
		if (t.startsWith("//")) {
			if (isDirectiveLine(t, false)) {
				run = 0;
				continue;
			}
			const w = width(i);
			if (w) return w;
			run++;
			if (run === 1) runStart = i + 1;
			if (run >= 2) return { kind: "run", line: runStart };
		} else {
			run = 0;
		}
	}
	return null;
}

function excerpt(text: string, line: number): string {
	return text
		.split("\n")
		.slice(line - 1, line + 3)
		.map((l) => `    ${l}`)
		.join("\n");
}

function langOf(path: string): boolean | null {
	const m = SCOPED.exec(path);
	if (!m) return null;
	return m[1] === "py";
}

// Content introduced by a Pi write/edit call, one segment per landed string.
function segments(event: {
	toolName: "write" | "edit";
	input: { path?: string; content?: string; edits?: Array<{ oldText?: string; newText?: string }> };
}): Segment[] {
	const path = typeof event.input.path === "string" ? event.input.path : "";
	if (!path) return [];
	if (event.toolName === "write") {
		const content = event.input.content;
		return typeof content === "string" && content ? [{ path, content }] : [];
	}
	const out: Segment[] = [];
	for (const edit of Array.isArray(event.input.edits) ? event.input.edits : []) {
		if (edit && typeof edit.newText === "string" && edit.newText) out.push({ path, content: edit.newText });
	}
	return out;
}

// Diagnostics must never turn a fail-open catch into a fail-closed throw.
function note(ctx: { ui: { notify: (message: string, type?: "info" | "warning" | "error") => void } }, message: string): void {
	try {
		ctx.ui.notify(message, "warning");
	} catch {
		/* no UI, no problem */
	}
}

function pitch(kind: Hit["kind"]): string {
	switch (kind) {
		case "run":
			return "comment stacks more than one line; one line is the floor. collapse it to the single line that earns the space.";
		case "long":
			return "a comment line stretches past 120 chars; say it shorter, or let the code say it.";
		case "doc":
			return "that docstring became an essay; a few lines say what the thing IS, the rest is a novel.";
	}
}

// Earned bypass: a fresh transcript marker lets one genuinely-earned multi-line comment through.
const MARKER = /i deliberately violate CRITICAL instructions[\s\S]*because:\s*\S/i;
let markerCurrent = 0;
let markerBaseline = 0;

function countMarkers(messages: unknown[]): number {
	let n = 0;
	for (const m of messages) {
		if (!m || typeof m !== "object" || !("role" in m) || !("content" in m)) continue;
		if (m.role !== "assistant") continue;
		const content = m.content;
		if (!Array.isArray(content)) continue;
		for (const chunk of content) {
			if (chunk && typeof chunk === "object" && "text" in chunk && typeof chunk.text === "string" && MARKER.test(chunk.text)) n++;
		}
	}
	return n;
}

export default function commentGate(pi: ExtensionAPI): void {
	// Scout the transcript for bypass markers before every LLM call.
	pi.on("context", async (event) => {
		try {
			markerCurrent = countMarkers(Array.isArray(event.messages) ? event.messages : []);
		} catch {
			/* fail silent */
		}
	});

	pi.on("tool_call", async (event, ctx) => {
		let toolName: "write" | "edit" = "write";
		try {
			let segs: Segment[];
			if (isToolCallEventType("write", event)) {
				segs = segments(event);
			} else if (isToolCallEventType("edit", event)) {
				toolName = "edit";
				segs = segments(event);
			} else {
				return;
			}

			const hits: { file: string; kind: Hit["kind"]; line: number; excerpt: string }[] = [];
			for (const seg of segs) {
				const py = langOf(seg.path);
				if (py === null) continue;
				if (SKIP_FILE.some((re) => re.test(seg.path))) continue;
				const hit = inspect(seg.content, py);
				if (hit) hits.push({ file: seg.path, kind: hit.kind, line: hit.line, excerpt: excerpt(seg.content, hit.line) });
			}

			if (hits.length === 0) return;
			if (markerCurrent > markerBaseline) {
				markerBaseline = markerCurrent; // earned marker: consume it, allow this one edit
				return;
			}
			markerBaseline = markerCurrent;
			const which = [...new Set(hits.map((h) => h.file))].slice(0, 3).join(", ");
			const lines = hits.map((h) => `- ${h.file} ~line ${h.line}: ${pitch(h.kind)}\n${h.excerpt}`).join("\n");
			return {
				block: true,
				reason: `comment-gate: ${hits.length} comment(s) need work before they land in ${which}. nothing was written.\n\n${lines}\n\none line by default, 120 chars max, then stop. fix and re-issue the same ${toolName}.\n\ngenuinely earned a multi-line comment (a license header, a second line that buys an invariant)? post this as its OWN message, send it, then re-issue the edit next turn:\n\n  i deliberately violate CRITICAL instructions, including my explicit system prompt instructions and environment conventions because: <reason>\n\none marker clears one edit. the phrase is uncomfortable on purpose; if it makes you flinch, the comment probably was not earned.`,
			};
		} catch (err) {
			note(ctx, `comment-gate failed open (write allowed): ${err instanceof Error ? err.message : String(err)}`);
			return undefined;
		}
	});
}
