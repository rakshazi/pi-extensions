import { addedFacts } from "../added.ts";
import { ASK, DELEGATE, EDIT, MEMORY_WRITE, SEARCH_TOOLS, WEB } from "../classify.ts";
import { workFacts } from "../clock.ts";
import type { SessionState } from "../facts.ts";
import { pathFacts } from "../paths.ts";
import type { Signal } from "../types.ts";
import { bash } from "./bash.ts";
import { type Ctx, MINUTE, sha1 } from "./ctx.ts";

export type ToolSignal = Extract<Signal, { kind: "tool" }>;

export const TOOL_SEQ = [
	"web.search", "web.fetch", "web.browser", "delegate.bg", "delegate.wide", "delegate.review", "tool.todo", "tool.ext", "tool.mcp",
	"tool.slow", "tool.epic", "bash.fail", "err.3", "err.recover", "read.paged", "read.again", "read.streak",
	"edit.multi", "edit.mega", "edit.fail", "edit.fail3", "write.new", "write.big", "write.tiny", "write.over", "write.lines", "work.unattended",
];
const BUILTIN = ["read", "bash", "edit", "write", "grep", "find", "ls"];
const KNOWN = [...BUILTIN, ...WEB, ...DELEGATE, ...ASK, ...MEMORY_WRITE, ...EDIT, ...SEARCH_TOOLS];

function bumpPath(m: Map<string, number>, path: string | undefined): number {
	if (path === undefined) return 0;
	const k = sha1(path);
	const n = (m.get(k) ?? 0) + 1;
	m.set(k, n);
	return n;
}

export function tool(signal: ToolSignal, c: Ctx): void {
	const { s, facts, sc, add } = c;
	const { name, ok } = signal;
	const errBefore = s.errRun;
	facts.add("tool");
	if (!s.tools.has(name)) {
		s.tools.add(name);
		facts.add("tool.new");
	}
	if (ok) {
		facts.add("tool.ok");
		s.okRun++;
		s.errRun = 0;
		if (s.okRun === 200) facts.add("streak.200");
		if (s.okRun === 1000) facts.add("streak.1000");
		if ((signal.ms ?? 0) >= 300_000) facts.add("tool.long");
	} else {
		facts.add("tool.err");
		s.errRun++;
		s.okRun = 0;
		if (s.errRun === 10) facts.add("roast.error-wall");
	}
	if (ok) toolByName(signal, s, sc, facts);
	if (name === "bash") bash(signal, c);

	const delegate = DELEGATE.includes(name);
	if (delegate && ++s.delegates === 3) add("delegate.wide");
	if (!ok) {
		s.runErrors++;
		if (s.errRun === 3) add("err.3");
		if (name === "bash") add("bash.fail");
	}
	s.readRun = ok && name === "read" ? s.readRun + 1 : 0;
	if (name === "edit") {
		s.editFails = ok ? 0 : s.editFails + 1;
		if (!ok) add("edit.fail");
		if (s.editFails === 3) add("edit.fail3");
	}
	if (ok) {
		if (errBefore >= 5) add("err.recover");
		if (name === "web_search") add("web.search");
		if (name === "web_fetch") add("web.fetch");
		if (name.startsWith("agent_browser")) add("web.browser");
		if (delegate && signal.background) add("delegate.bg");
		if (delegate && signal.reviewer) add("delegate.review");
		if (!delegate && /todo|task_|plan_/i.test(name)) add("tool.todo");
		if (!KNOWN.includes(name)) add("tool.ext");
		if (name.includes("__") || name.startsWith("mcp")) add("tool.mcp");
		if ((signal.ms ?? 0) >= MINUTE) add("tool.slow");
		if ((signal.ms ?? 0) >= 30 * MINUTE) add("tool.epic");
		if (name === "read") {
			if (signal.paged) add("read.paged");
			if (bumpPath(s.reads, signal.path) === 5) add("read.again");
			if (s.readRun === 10) add("read.streak");
		}
		if (name === "edit" && (signal.edits ?? 0) >= 5) add("edit.multi");
		if (name === "edit" && (signal.edits ?? 0) >= 20) add("edit.mega");
		if (name === "write") {
			const text = signal.added ?? "";
			const lines = text === "" ? 0 : text.replace(/\n$/, "").split("\n").length;
			add("write.new");
			if (lines >= 300) add("write.big");
			if (lines <= 1) add("write.tiny");
			if (bumpPath(s.writes, signal.path) === 3) add("write.over");
			c.amount("write.lines", lines);
		}
		if (signal.path !== undefined) add(...pathFacts(signal.path, name));
		if (EDIT.includes(name) && signal.added !== undefined) add(...addedFacts(signal.added));
	}
	add(...workFacts(c.env.now));
	if (s.runStart > 0 && c.now - s.runStart >= 30 * MINUTE && !s.ran.has("work.unattended")) {
		s.ran.add("work.unattended");
		add("work.unattended");
	}
}

function toolByName(t: ToolSignal, s: SessionState, sc: (k: string) => number, facts: Set<string>): void {
	if (t.name === "read") facts.add("read.ok");
	if (EDIT.includes(t.name)) {
		facts.add("edit.ok");
		if (t.path !== undefined) {
			const key = sha1(t.path);
			const n = (s.pathEdits.get(key) ?? 0) + 1;
			s.pathEdits.set(key, n);
			if (n === 50) facts.add("roast.edit-loop");
		}
		if (sc("read.ok") === 0 && sc("edit.ok") === 4) facts.add("roast.no-read");
	}
	if (SEARCH_TOOLS.includes(t.name)) facts.add("search.ok");
	if (WEB.includes(t.name)) facts.add("web.ok");
	if (DELEGATE.includes(t.name)) facts.add("delegate.ok");
	if (ASK.includes(t.name)) facts.add("ask.ok");
	if (MEMORY_WRITE.includes(t.name)) facts.add("memory.write");
}
