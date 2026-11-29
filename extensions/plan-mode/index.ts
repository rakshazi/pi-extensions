import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { checkPlan, startPlan } from "./check.ts";
import { bashBlockReason, resolvePlanTarget } from "./gate.ts";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const PLAN_DIR = process.env.PLAN_DIR || path.join(os.homedir(), ".pi", "plans");
const ENTRY = "plan-mode";
const CONTEXT_TYPE = "plan-mode-context";
const PLAN_TOOLS = ["plan_start", "plan_submit"];
const VERDICT = /^[#*`\s]*Verdict:\s*(.+?)[*`\s]*$/im;
// Extensions reload per session (no module cache), so the title for the implementing session crosses on globalThis.
const TITLE_KEY = Symbol.for("plan-mode/implement-title");
const handoff = globalThis as unknown as Record<symbol, string | undefined>;

const AFTER_REVIEW = `For each finding, read the file:line it cites. Where the reviewer is right, change the plan with edit. Where the code refutes the finding, leave the plan as it is.
A P0 saying the change should not be built: NEVER decide it yourself. Call ask_user_question, quote the finding, and offer three options: rework the plan as the finding says, keep the plan as it is, drop the plan. Then do what the user picked. On "drop the plan", stop and make no further tool calls.
When ask_user_question is absent from your tools, keep the plan as it is: the user sees the verdict in the approval dialog.
Then call plan_submit again. It shows the plan to the user.`;

const NEW_SESSION = "Approve and implement in new session";
const HERE = "Approve and implement here";
const REFINE = "Refine";
const SAVE = "Save plan and exit";
const OPEN = "Open plan in editor";

interface PlanState {
	enabled: boolean;
	planPath?: string;
	root?: string;
	reviewed: boolean;
	verdict?: string;
}

type Content = string | { type: string; text?: string }[];
type LooseMessage = { role: string; content?: Content; customType?: string; timestamp?: number };

function text(t: string, isError = false) {
	return { content: [{ type: "text" as const, text: t }], details: {}, isError };
}

function today(): string {
	const d = new Date();
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function reminder(planPath: string | undefined): string {
	return `[plan mode] Read-only. write and edit work on ${planPath ?? "none yet, call plan_start"} only, and bash must not change state. Record findings in the plan as you learn them. Ask the user only through ask_user_question. When the plan is complete call plan_submit. Never ask for approval in prose and never start implementing.`;
}

export default function planMode(pi: ExtensionAPI) {
	const template = fs.readFileSync(path.join(DIR, "template.md"), "utf8");
	const prompt = fs.readFileSync(path.join(DIR, "prompt.md"), "utf8");
	const approved = fs.readFileSync(path.join(DIR, "approved.md"), "utf8");
	let state: PlanState = { enabled: false, reviewed: false };
	let needFull = false;
	let pending: { kind: "new" | "exit"; planPath: string } | undefined;

	const persist = () => pi.appendEntry(ENTRY, { ...state });

	function setPlanTools(on: boolean): void {
		const others = pi.getActiveTools().filter((name) => !PLAN_TOOLS.includes(name));
		pi.setActiveTools(on ? [...others, ...PLAN_TOOLS] : others);
	}

	function enter(ctx: ExtensionContext): void {
		state.enabled = true;
		needFull = true;
		setPlanTools(true);
		ctx.ui.setStatus(ENTRY, "⏸ plan");
		persist();
	}

	function leave(ctx: ExtensionContext): void {
		state.enabled = false;
		setPlanTools(false);
		ctx.ui.setStatus(ENTRY, undefined);
		persist();
	}

	pi.registerFlag("plan", { description: "Start in plan mode", type: "boolean", default: false });

	function restore(ctx: ExtensionContext): void {
		const saved = ctx.sessionManager
			.getBranch()
			.filter((entry) => entry.type === "custom" && (entry as { customType?: string }).customType === ENTRY)
			.pop() as { data?: PlanState } | undefined;
		state = saved?.data ? { ...saved.data } : { enabled: false, reviewed: false };
		pending = undefined;
		needFull = state.enabled;
		setPlanTools(state.enabled);
		ctx.ui.setStatus(ENTRY, state.enabled ? "⏸ plan" : undefined);
	}

	pi.on("session_start", async (event, ctx) => {
		restore(ctx);
		const title = handoff[TITLE_KEY];
		delete handoff[TITLE_KEY];
		if (event.reason === "new" && title) pi.setSessionName(title);
		// A session opened by /implement starts with reason "new" and must not plan again.
		if (!state.enabled && pi.getFlag("plan") === true && event.reason === "startup") enter(ctx);
	});

	pi.on("session_tree", async (_event, ctx) => {
		restore(ctx);
	});

	pi.on("session_compact", async () => {
		if (state.enabled) needFull = true;
	});

	pi.registerCommand("plan", {
		description: "Toggle plan mode: read-only investigation that ends in an approved plan file",
		handler: async (args, ctx) => {
			if (state.enabled) {
				leave(ctx);
				ctx.ui.notify(`Plan mode off.${state.planPath ? ` Plan kept at ${state.planPath}.` : ""}`, "info");
				return;
			}
			enter(ctx);
			const task = args.trim();
			if (task) pi.sendUserMessage(task);
		},
	});

	pi.registerTool({
		name: "plan_start",
		label: "Plan start",
		description:
			"Create or reopen the plan file for this task. It becomes the only file write and edit may change.",
		parameters: Type.Object({
			slug: Type.String({ description: "2 to 5 lowercase words joined by hyphens, naming the task" }),
		}),
		defaultActive: false,
		async execute(_id, params, _signal, _onUpdate, ctx) {
			if (!state.enabled) return text("plan_start works only in plan mode. The user enters it with /plan.", true);
			const git = await pi.exec("git", ["rev-parse", "--show-toplevel"], { cwd: ctx.cwd });
			const root = git.code === 0 ? git.stdout.trim() : ctx.cwd;
			let started: { path: string; existing: boolean };
			try {
				started = startPlan(params.slug, PLAN_DIR, root, template, today());
			} catch (err) {
				return text(err instanceof Error ? err.message : String(err), true);
			}
			state = { enabled: true, planPath: started.path, root, reviewed: false };
			persist();
			return text(
				started.existing
					? `EXISTING plan file: ${started.path}. Read it before you edit it.`
					: `NEW plan file: ${started.path}. It holds five sections, still unwritten.`,
			);
		},
	});

	async function approval(ctx: ExtensionContext, planPath: string, unverified: number) {
		const name = path.basename(planPath);
		const title = `Plan: ${name} | Review: ${state.verdict ?? "none"} | Unverified: ${unverified}`;
		for (;;) {
			const choice = await ctx.ui.select(title, [NEW_SESSION, HERE, REFINE, SAVE, OPEN]);
			if (choice === NEW_SESSION) {
				pending = { kind: "new", planPath };
				return { ...text("Approved. Implementation starts in a new session. Stop now and make no further tool calls."), terminate: true };
			}
			if (choice === HERE) {
				leave(ctx);
				return text(
					`Plan approved. Write access is restored. Execute ${planPath} step by step and verify each step before the next. Where the plan conflicts with what you explored earlier, the plan wins. Where a <rule-reminder> conflicts with a literal in the plan, follow the rule, unless the plan names that rule and waives it with a reason.`,
				);
			}
			if (choice === REFINE) {
				const wish = await ctx.ui.editor("What should change in the plan?", "");
				if (!wish?.trim()) continue;
				return text(`The user wants changes before approving:\n${wish}\nUpdate the plan with edit, then call plan_submit again.`);
			}
			if (choice === SAVE) {
				pending = { kind: "exit", planPath };
				return {
					...text(`Plan saved: ${planPath}. The user implements it later with /implement ${planPath}. Stop now and make no further tool calls.`),
					terminate: true,
				};
			}
			if (choice === OPEN) {
				const current = fs.readFileSync(planPath, "utf8");
				const edited = await ctx.ui.editor(name, current);
				if (edited !== undefined && edited !== current) fs.writeFileSync(planPath, edited);
				continue;
			}
			return {
				...text("The user closed the dialog without deciding. Plan mode stays on. Stop and wait for the user's next message."),
				terminate: true,
			};
		}
	}

	pi.registerTool({
		name: "plan_submit",
		label: "Plan submit",
		description:
			"Check the plan file. The first passing check runs plan-reviewer and returns its findings; the next call shows the plan to the user for approval.",
		parameters: Type.Object({}),
		defaultActive: false,
		// Two plan_submit calls in one batch must not review or open the dialog side by side.
		executionMode: "sequential",
		async execute(_id, _params, signal, _onUpdate, ctx) {
			if (pending) return { ...text("Implementation is already queued. Stop now and make no further tool calls."), terminate: true };
			if (!state.enabled) return text("plan_submit works only in plan mode. The plan is already approved.", true);
			const planPath = state.planPath;
			if (!planPath) return text("Call plan_start with a slug first.", true);
			if (!fs.existsSync(planPath)) return text(`No plan file at ${planPath}. Call plan_start again.`, true);
			const root = state.root ?? ctx.cwd;
			const result = checkPlan(fs.readFileSync(planPath, "utf8"), root);
			if (result.fails.length > 0) {
				const fix = `FAIL: ${result.fails.length} problems. Fix each one with edit, then call plan_submit again.`;
				return text([...result.fails, ...result.notes, fix].join("\n"));
			}
			if (!state.reviewed) {
				const out = await ctx.executeTool("Agent", {
					subagent_type: "plan-reviewer",
					description: "Review the plan",
					prompt: `The plan under review is the file ${planPath}. Read that file first: its text is the plan. The code it describes is in ${root}.`,
					run_in_background: false,
				});
				const body = out.result.content
					.filter((block) => block.type === "text")
					.map((block) => (block as { text: string }).text)
					.join("\n");
				// Esc mid-review: leave reviewed false so the next plan_submit reviews again.
				if (signal?.aborted) return text(body || "Review interrupted.", true);
				state.reviewed = true;
				if (!out.isError) {
					state.verdict = body.match(VERDICT)?.[1] ?? "no verdict line";
					persist();
					return text(`${body}\n\n${AFTER_REVIEW}`);
				}
				if (ctx.tools.some((tool) => tool.name === "Agent")) {
					state.verdict = "failed";
					persist();
					return text(`${body}\nCall plan_submit again: the plan goes to the user marked as unreviewed.`);
				}
				state.verdict = "skipped, no Agent tool";
				persist();
			}
			if (!ctx.hasUI) return { ...text(`Plan ready: ${planPath}\nReview: ${state.verdict}`), terminate: true };
			return approval(ctx, planPath, result.notes.length);
		},
	});

	pi.on("agent_settled", async (event, ctx) => {
		if (!pending) return;
		const next = pending;
		pending = undefined;
		if (next.kind === "new" && event.aborted) {
			ctx.ui.notify(`Plan approved, run aborted. Start it with /implement ${next.planPath}`, "warning");
			return;
		}
		if (next.kind === "new") {
			pi.sendUserMessage(`/implement ${next.planPath}`, { expandPromptTemplates: true });
			return;
		}
		ctx.ui.notify(`Plan saved: ${next.planPath}`, "info");
		ctx.shutdown();
	});

	pi.registerCommand("implement", {
		description: "Implement a plan file, in a new session unless this one has no messages yet",
		handler: async (args, ctx) => {
			const arg = args.trim();
			const planPath = arg ? resolvePlanTarget(arg, ctx.cwd) : state.planPath;
			if (!planPath) {
				ctx.ui.notify("Usage: /implement <path to plan>", "warning");
				return;
			}
			let content = "";
			try {
				content = fs.readFileSync(planPath, "utf8");
			} catch {}
			if (!content.trim()) {
				ctx.ui.notify(`No plan file at ${planPath}`, "error");
				return;
			}
			const message = approved.replaceAll("{{PLAN_PATH}}", () => planPath).replaceAll("{{PLAN}}", () => content);
			const title = `${pi.getSessionName() || path.basename(planPath, ".md").replace(/^\d{4}-\d{2}-\d{2}-/, "")} (imp)`;
			const fresh = !ctx.sessionManager.getBranch().some((entry) => entry.type === "message");
			if (fresh) {
				if (state.enabled) leave(ctx);
				pi.setSessionName(title);
				pi.sendUserMessage(message);
				return;
			}
			handoff[TITLE_KEY] = title;
			// After the switch the captured pi and ctx are stale: send only through the replacement context.
			const result = await ctx.newSession({
				parentSession: ctx.sessionManager.getSessionFile(),
				withSession: async (replaced) => {
					await replaced.sendUserMessage(message);
				},
			});
			if (result.cancelled) delete handoff[TITLE_KEY];
		},
	});

	pi.on("tool_call", async (event, ctx) => {
		if (!state.enabled) return;
		if (event.toolName === "write" || event.toolName === "edit") {
			const target = (event.input as { path?: unknown }).path;
			if (state.planPath && typeof target === "string" && resolvePlanTarget(target, ctx.cwd) === state.planPath) return;
			return {
				block: true,
				reason: state.planPath
					? `Plan mode: the only writable file is ${state.planPath}. Put this change into the plan as a step.`
					: "Plan mode: call plan_start with a slug first. It creates the only file you may write.",
			};
		}
		if (event.toolName === "bash") {
			const reason = bashBlockReason(String((event.input as { command?: unknown }).command ?? ""));
			if (reason) return { block: true, reason };
		}
	});

	pi.on("before_agent_start", async (event) => {
		if (!state.enabled || !needFull || event.messageType !== "user") return;
		needFull = false;
		return { message: { customType: CONTEXT_TYPE, content: prompt, display: false } };
	});

	pi.on("context", async (event) => {
		if (!state.enabled) {
			const kept = event.messages.filter((m) => (m as { customType?: string }).customType !== CONTEXT_TYPE);
			return kept.length === event.messages.length ? undefined : { messages: kept };
		}
		const messages = event.messages as unknown as LooseMessage[];
		const last = messages[messages.length - 1];
		const note = reminder(state.planPath);
		if (last && ["user", "custom", "toolResult"].includes(last.role) && Array.isArray(last.content)) {
			last.content.push({ type: "text", text: note });
		} else if (last && ["user", "custom", "toolResult"].includes(last.role) && typeof last.content === "string") {
			last.content += `\n\n${note}`;
		} else {
			messages.push({ role: "user", content: [{ type: "text", text: note }], timestamp: Date.now() });
		}
		return { messages: event.messages };
	});
}
