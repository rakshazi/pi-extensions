import type { ExtensionAPI, ExtensionContext, ToolExecutionEndEvent, TurnEndEvent } from "@earendil-works/pi-coding-agent";
import { DELEGATE } from "./classify.ts";
import { createEngine, type Engine } from "./engine.ts";
import { newSession, type SessionState } from "./facts.ts";
import { openStore, type Store } from "./store.ts";
import type { Achievement, Signal, UiEvent } from "./types.ts";

export interface Presenter {
	celebrate(a: Achievement, live: boolean): void;
	settled(unlocked: Achievement[]): void;
	status(text: string | undefined): void;
	warn(text: string): void;
	stop(): void;
}

export interface WireDeps {
	stateDir: () => string;
	clock: () => Date;
	present: Presenter;
	catalog: Achievement[];
}

// Session-scoped counters survive /reload, which loads this module afresh.
const KEY = Symbol.for("achievements.sessions");
const g = globalThis as typeof globalThis & { [KEY]?: Map<string, SessionState> };
const sessions = (g[KEY] ??= new Map());

export const NOTE_TYPE = "achievement-note";
const NOTE_MAX = 5;
// short enough to name every title and still let the model finish the user's task
export const NOTE_ASK = "Congratulate the user with unlocking the achievements above in one short, humorous sentence in your reply to the user, and keep the rest of your reply as it would have been.";
const RANK = { legendary: 0, epic: 1, rare: 2, roast: 3, common: 4 };

export interface View {
	unlocked: ReadonlyMap<string, { at: number }>;
	progress: (a: Achievement) => { have: number; need: number } | undefined;
	roasts: boolean;
}

type Args = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v : undefined);

export function toolSignal(name: string, args: Args | undefined, event: Pick<ToolExecutionEndEvent, "isError" | "durationMs" | "result">): Signal {
	const a = args ?? {};
	const content: unknown[] = Array.isArray(event.result?.content) ? event.result.content : [];
	const output =
		name === "bash"
			? content
					.filter((c): c is { type: "text"; text: string } => typeof c === "object" && c !== null && "text" in c && typeof c.text === "string")
					.map((c) => c.text)
					.join("\n")
			: undefined;
	const edits = Array.isArray(a.edits) ? (a.edits as { newText?: unknown }[]) : undefined;
	const added = name === "edit" && edits ? edits.map((e) => str(e.newText) ?? "").join("\n") : name === "write" ? str(a.content) : undefined;
	const delegate = DELEGATE.includes(name);
	return {
		kind: "tool", name, ok: !event.isError, ms: event.durationMs, command: str(a.command), path: str(a.path), output,
		added, edits: edits?.length, paged: name === "read" && a.offset !== undefined,
		background: delegate ? a.run_in_background === true : undefined,
		reviewer: delegate ? /review/i.test(`${str(a.subagent_type) ?? ""} ${str(a.description) ?? ""}`) : undefined,
	};
}

export function turnSignal(event: Pick<TurnEndEvent, "message" | "toolResults">, ctx: Pick<ExtensionContext, "getContextUsage">): Signal {
	const m = event.message;
	const base = { kind: "turn" as const, tools: event.toolResults.length, contextPct: ctx.getContextUsage()?.percent ?? undefined };
	if (m.role !== "assistant") return { ...base, text: "", thinking: 0, stop: "" };
	let text = "";
	let thinking = 0;
	for (const c of m.content) {
		if (c.type === "text") text += (text ? "\n" : "") + c.text;
		else if (c.type === "thinking") thinking += c.thinking.length;
	}
	const u = m.usage;
	return { ...base, text, thinking, stop: m.stopReason, usage: { input: u.input, output: u.output, cacheRead: u.cacheRead, cost: u.cost.total } };
}

export function noteText(list: Achievement[], more: number): string {
	const lines = list.map((a) => `[achievements] "${a.title}" (${a.roast ? "roast" : a.rarity}): ${a.description} ${a.flavor}`);
	if (more > 0) lines.push(`[achievements] ...and ${more} more.`);
	lines.push(NOTE_ASK);
	return lines.join("\n");
}

// view() is undefined while tracking is off: print mode, the setting, or an unusable store
export function wire(pi: ExtensionAPI, deps: WireDeps): { view(): View | undefined; signal(what: UiEvent): void } {
	const { present, catalog } = deps;
	const byId = new Map(catalog.map((a) => [a.id, a]));
	const coreTotal = catalog.filter((a) => !a.roast).length;
	const stash = new Map<string, Args | undefined>();
	let store: Store | undefined;
	let engine: Engine | undefined;
	let session: SessionState = newSession();
	let run: Achievement[] = [];
	let pending: Achievement[] = [];
	let roasts = true;
	let tell = true;

	const pill = () => {
		if (!store) return;
		let n = 0;
		for (const id of store.unlocked().keys()) {
			const a = byId.get(id);
			if (a && !a.roast) n++;
		}
		present.status(`🏆 ${n}/${coreTotal}`);
	};

	// outsideRun: no agent_settled may follow, so cards and splashes go out now
	const handle = (signal: Signal, outsideRun = false): void => {
		if (!engine) return;
		const hit = engine.handle(signal, session, deps.clock()).map((u) => byId.get(u.id)).filter((a) => a !== undefined);
		for (const a of hit) present.celebrate(a, true);
		if (outsideRun && hit.length > 0) present.settled(hit);
		else run.push(...hit);
		if (tell) pending.push(...hit);
		if (hit.length > 0) pill();
	};

	// one note per boundary at most; it rides the boundary's entries, so Pi persists it ahead of the next provider request
	const flush = (event: Pick<TurnEndEvent, "entries">) => {
		if (!engine || pending.length === 0) return undefined;
		const sorted = pending.sort((a, b) => RANK[a.roast ? "roast" : a.rarity] - RANK[b.roast ? "roast" : b.rarity]);
		pending = [];
		const content = noteText(sorted.slice(0, NOTE_MAX), Math.max(0, sorted.length - NOTE_MAX));
		const out = { entries: [...event.entries, { type: "custom_message" as const, customType: NOTE_TYPE, content, display: false }] };
		try {
			handle({ kind: "ui", what: "note" });
		} catch {
			// a held write lock costs this one tick of the note counter; the note itself still goes out
		}
		return out;
	};

	pi.on("session_start", (event, ctx: ExtensionContext) => {
		if (ctx.mode !== "tui") return;
		const all: Record<string, unknown> = { ...pi.getSettings() };
		const mine = typeof all.achievements === "object" && all.achievements !== null ? all.achievements : {};
		if ("enabled" in mine && mine.enabled === false) return;
		try {
			store = openStore(deps.stateDir());
		} catch (e) {
			present.warn(`achievements: state store unavailable, tracking is off for this session (${e instanceof Error ? e.message : String(e)})`);
			return;
		}
		roasts = !("roasts" in mine && mine.roasts === false);
		tell = !("tellAgent" in mine && mine.tellAgent === false);
		engine = createEngine({ store, catalog, roasts });
		const id = ctx.sessionManager.getSessionId();
		session = sessions.get(id) ?? newSession();
		sessions.set(id, session);
		handle({ kind: "start", reason: event.reason }, true);
		if (event.reason === "fork") handle({ kind: "fork" }, true);
		const unseen = [...store.unlocked()].filter(([id, u]) => !u.seen && byId.has(id)).map(([id]) => id);
		const claimed = store.markSeen(unseen);
		for (const id of claimed) present.celebrate(byId.get(id)!, false);
		pill();
	});

	pi.on("input", (event) => {
		if (event.source !== "interactive" || event.text.startsWith("!")) return undefined;
		handle({ kind: "prompt", text: event.text, images: event.images?.length ?? 0, streaming: event.streamingBehavior });
		return undefined;
	});

	pi.on("user_bash", (event) => {
		handle({ kind: "ubash", command: event.command }, true);
		return undefined;
	});

	pi.on("tool_execution_start", (event) => {
		if (engine && !event.parentToolCallId) stash.set(event.toolCallId, event.args);
	});

	pi.on("tool_execution_end", (event) => {
		if (event.parentToolCallId) return;
		const args = stash.get(event.toolCallId);
		stash.delete(event.toolCallId);
		handle(toolSignal(event.toolName, args, event));
	});

	pi.on("turn_end", (event, ctx) => {
		handle(turnSignal(event, ctx));
		return flush(event);
	});

	pi.on("agent_before_settle", (event) => flush(event));

	pi.on("agent_settled", (event) => {
		if (!engine) return;
		handle({ kind: "settled", aborted: event.aborted });
		present.settled(run);
		run = [];
		pill();
	});

	pi.on("session_compact", (event) => handle({ kind: "compact", reason: event.reason }, true));
	pi.on("session_compact_failed", () => handle({ kind: "compact-failed" }, true));
	pi.on("session_tree", () => handle({ kind: "tree" }, true));
	pi.on("model_select", (event) => handle({ kind: "model", id: `${event.model.provider}/${event.model.id}` }, true));
	pi.on("thinking_level_select", (event) => handle({ kind: "thinking", level: event.level }, true));
	pi.on("mcp_servers_change", () => handle({ kind: "mcp" }, true));

	pi.on("session_shutdown", (event, ctx: ExtensionContext) => {
		try {
			if (engine && event.reason !== "reload") {
				sessions.delete(ctx.sessionManager.getSessionId());
				engine.handle({ kind: "shutdown" }, session, deps.clock(), false);
			}
		} finally {
			present.stop();
			store?.close();
			store = undefined;
			engine = undefined;
			stash.clear();
			pending = [];
		}
	});

	return {
		view() {
			if (!store || !engine) return undefined;
			const e = engine;
			return { unlocked: store.unlocked(), progress: (a) => e.progress(a, session), roasts };
		},
		signal(what) {
			handle({ kind: "ui", what }, true);
		},
	};
}
