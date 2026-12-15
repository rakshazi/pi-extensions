import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { getAgentDir, SettingsManager } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import {
	APPROVAL_ACTIONS,
	CHANGE_MODEL,
	HERE,
	MODEL_MENU_TITLE,
	NEW_SESSION,
	OPEN,
	REFINE,
	SAVE,
	initialApprovalState,
	type ApprovalResult,
} from "./approval.ts";
import { checkPlan, startPlan } from "./check.ts";
import { resolvePlanConfig, type PlanConfig } from "./config.ts";
import { bashBlockReason, resolvePlanTarget } from "./gate.ts";
import { implementationModels, modelLabel, type ModelChoice, type ModelLookup } from "./models.ts";
import { ApprovalPanel } from "./panel.ts";
import { answerText, decisionLines, requestBlock, withDecisions, withRequest } from "./request.ts";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const PLAN_DIR = process.env.PLAN_DIR || path.join(os.homedir(), ".pi", "plans");
const ENTRY = "plan-mode";
const CONTEXT_TYPE = "plan-mode-context";
const PLAN_TOOLS = ["plan_start", "plan_submit"];
const VERDICT = /^[#*`\s]*Verdict:\s*(.+?)[*`\s]*$/im;
interface ImplementHandoff {
	title: string;
	model?: ModelChoice;
}
// Extensions reload per session, so the title and model cross to the implementing session on globalThis.
const HANDOFF_KEY = Symbol.for("plan-mode/implement-handoff");
const handoff = globalThis as unknown as Record<symbol, ImplementHandoff | undefined>;

const AFTER_REVIEW = `For each finding in every review, read the file:line it cites. Where the reviewer is right, change the plan with edit. Where the code refutes the finding, leave the plan as it is.
A P0 saying the change should not be built: NEVER decide it yourself. Call ask_user_question, quote the finding, and offer three options: rework the plan as the finding says, keep the plan as it is, drop the plan. Then do what the user picked. On "drop the plan", stop and make no further tool calls.
When ask_user_question is absent from your tools, keep the plan as it is: the user sees the verdict in the approval dialog.
Then call plan_submit again. It shows the plan to the user.`;

interface PlanState {
	enabled: boolean;
	planPath?: string;
	root?: string;
	reviewed: boolean;
	verdict?: string;
	// what the user said for this plan, verbatim: the request first, then every answer and later message
	said?: string[];
	// how many of them were said before plan mode was last entered
	mark?: number;
	// the "Deciding myself" lines the user saw before this plan was started
	decisions?: string[];
	// this session created the plan file, so it writes the user's words and the decisions into it
	own?: boolean;
}

type Content = string | { type: string; text?: string }[];
type LooseMessage = { role: string; content?: Content; customType?: string; timestamp?: number };

function text(t: string, isError = false) {
	return { content: [{ type: "text" as const, text: t }], details: {}, isError };
}

interface PlanReviewRun {
	name: string;
	id?: string;
	failed: boolean;
	body: string;
}

function toolText(content: ReadonlyArray<{ type: string; text?: string }>): string {
	return content
		.filter((block) => block.type === "text")
		.map((block) => block.text ?? "")
		.join("\n");
}

function reviewSections(runs: PlanReviewRun[]): string {
	return runs
		.map((run) => `## ${run.name}\n\n${run.body.trim() || (run.failed ? "Review failed." : "Review interrupted.")}`)
		.join("\n\n");
}

function today(): string {
	const d = new Date();
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function reminder(planPath: string | undefined): string {
	if (!planPath) {
		return "[plan mode] Read-only, and bash must not change state. No plan file yet: look at what the request points to, then send the user your understanding and your questions (step 2). Call plan_start only after the user has answered. Never start implementing.";
	}
	return `[plan mode] Read-only. write and edit work on ${planPath} only, and bash must not change state. Record findings in the plan as you learn them. A new question for the user goes through ask_user_question, or into your reply when you do not have that tool. When the plan is complete call plan_submit. Never ask for plan approval in prose and never start implementing.`;
}

export default function planMode(pi: ExtensionAPI) {
	const template = fs.readFileSync(path.join(DIR, "template.md"), "utf8");
	const prompt = fs.readFileSync(path.join(DIR, "prompt.md"), "utf8");
	const approved = fs.readFileSync(path.join(DIR, "approved.md"), "utf8");
	let state: PlanState = { enabled: false, reviewed: false };
	let needFull = false;
	let pending: { kind: "new" | "exit"; planPath: string; model?: ModelChoice } | undefined;
	let queuedModel: ModelChoice | undefined;
	let selectedModel: ModelChoice | undefined;

	const persist = () => pi.appendEntry(ENTRY, { ...state });

	function setPlanTools(on: boolean): void {
		const others = pi.getActiveTools().filter((name) => !PLAN_TOOLS.includes(name));
		pi.setActiveTools(on ? [...others, ...PLAN_TOOLS] : others);
	}

	function heard(text: string): void {
		if (!text.trim()) return;
		state.said = [...(state.said ?? []), text];
		persist();
	}

	// Rewrites the plan file when the user's words or the intake decisions in it are missing, changed or behind.
	function syncRequest(planPath: string): void {
		if (!state.own) return;
		const current = fs.readFileSync(planPath, "utf8");
		const [request, ...rest] = state.said ?? [];
		const next = withDecisions(withRequest(current, requestBlock(request, rest)), state.decisions ?? []);
		if (next !== current) fs.writeFileSync(planPath, next);
	}

	function enter(ctx: ExtensionContext): void {
		selectedModel = undefined;
		state.enabled = true;
		state.mark = state.said?.length ?? 0;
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

	async function applyImplementationModel(ctx: ExtensionContext, choice: ModelChoice): Promise<string | undefined> {
		const model = ctx.modelRegistry.find(choice.provider, choice.id);
		if (!model) return `Model ${choice.provider}/${choice.id} is not available.`;
		if (ctx.model?.provider !== model.provider || ctx.model?.id !== model.id) {
			try {
				const applied = await pi.setModel(model);
				if (!applied) return `No API key for ${choice.provider}/${choice.id}.`;
			} catch (error) {
				return error instanceof Error ? error.message : String(error);
			}
		}
		if (choice.thinkingLevel !== undefined) pi.setThinkingLevel(choice.thinkingLevel);
		return undefined;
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
		const carried = handoff[HANDOFF_KEY];
		delete handoff[HANDOFF_KEY];
		if (event.reason === "new" && carried) {
			pi.setSessionName(carried.title);
			if (carried.model) {
				const error = await applyImplementationModel(ctx, carried.model);
				if (error) ctx.ui.notify(`${error} Using this session's default model.`, "warning");
			}
		}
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
		// It rewrites the plan file, so it must not run beside an edit of the same batch.
		executionMode: "sequential",
		async execute(_id, params, _signal, _onUpdate, ctx) {
			if (!state.enabled) return text("plan_start works only in plan mode. The user enters it with /plan.", true);
			const current = state.planPath ? path.basename(state.planPath).slice("0000-00-00-".length) : undefined;
			// the request plus one answer: a new plan file needs the user's word on how the request was read
			if (current !== `${params.slug}.md` && (state.said?.length ?? 0) - (state.mark ?? 0) < 2) {
				return text(
					"The user has not answered yet. Send your understanding and your questions (step 2), make no further tool calls, and end the turn. Call plan_start after the user's reply.",
					true,
				);
			}
			const git = await pi.exec("git", ["rev-parse", "--show-toplevel"], { cwd: ctx.cwd });
			const root = git.code === 0 ? git.stdout.trim() : ctx.cwd;
			let started: { path: string; existing: boolean };
			try {
				const config = resolvePlanConfig(SettingsManager.create(ctx.cwd, getAgentDir()).getGlobalSettings());
				started = startPlan(params.slug, PLAN_DIR, root, template, today(), config.implementationReviewers);
			} catch (err) {
				return text(err instanceof Error ? err.message : String(err), true);
			}
			const previousPlanPath = state.planPath;
			if (started.path !== previousPlanPath) selectedModel = undefined;
			if (state.planPath === started.path) {
				state = { ...state, root, reviewed: false };
			} else if (started.existing) {
				// a plan from another session keeps the words it already holds
				state = { enabled: true, planPath: started.path, root, reviewed: false, own: false };
			} else {
				// what the user said since plan mode was last entered, as the refusal above counts
				const said = (state.said ?? []).slice(state.mark ?? 0);
				// the latest "Deciding myself" list the model sent the user
				const decisions = ctx.sessionManager
					.getBranch()
					.map((entry) =>
						entry.type === "message" && entry.message.role === "assistant" ? decisionLines(toolText(entry.message.content)) : undefined,
					)
					.filter((found) => found !== undefined)
					.pop();
				state = { enabled: true, planPath: started.path, root, reviewed: false, said, mark: 0, decisions, own: true };
			}
			persist();
			syncRequest(started.path);
			return text(
				started.existing
					? `EXISTING plan file: ${started.path}. Read it before you edit it.`
					: `NEW plan file: ${started.path}. It holds seven sections, still unwritten.`,
			);
		},
	});

	async function approval(ctx: ExtensionContext, planPath: string, unverified: number, models: readonly ModelChoice[]) {
		const name = path.basename(planPath);
		const title = `Plan: ${name} | Review: ${state.verdict ?? "none"} | Unverified: ${unverified}`;
		let modelIndex = selectedModel
			? models.findIndex((model) => model.provider === selectedModel!.provider && model.id === selectedModel!.id)
			: -1;
		if (modelIndex < 0) modelIndex = initialApprovalState(models).modelIndex;

		async function choose(): Promise<ApprovalResult | undefined> {
			if (ctx.mode === "tui") {
				return ctx.ui.custom<ApprovalResult | undefined>(
					(tui, theme, _keybindings, done) =>
						new ApprovalPanel(
							tui,
							theme,
							{
								title,
								actions: APPROVAL_ACTIONS,
								models,
								initial: { actionIndex: 0, modelIndex, menuOpen: false },
							},
							done,
						),
				);
			}
			for (;;) {
				if (models.length >= 2) {
					const choice = await ctx.ui.select(`${title} | Model: ${modelLabel(models[modelIndex])}`, [
						...APPROVAL_ACTIONS,
						CHANGE_MODEL,
					]);
					if (choice === undefined) return undefined;
					if (choice === CHANGE_MODEL) {
						const picked = await ctx.ui.select(MODEL_MENU_TITLE, models.map(modelLabel));
						if (picked !== undefined) {
							const found = models.findIndex((model) => modelLabel(model) === picked);
							if (found >= 0) modelIndex = found;
						}
						continue;
					}
					if (APPROVAL_ACTIONS.includes(choice)) return { action: choice, model: models[modelIndex] };
					continue;
				}
				const choice = await ctx.ui.select(title, [...APPROVAL_ACTIONS]);
				if (choice === undefined) return undefined;
				if (APPROVAL_ACTIONS.includes(choice)) return { action: choice, model: models[modelIndex] };
			}
		}

		for (;;) {
			const picked = await choose();
			if (!picked) {
				return {
					...text("The user closed the dialog without deciding. Plan mode stays on. Stop and wait for the user's next message."),
					terminate: true,
				};
			}
			selectedModel = picked.model;
			const pickedIndex = picked.model ? models.indexOf(picked.model) : -1;
			if (pickedIndex >= 0) modelIndex = pickedIndex;
			if (picked.action === NEW_SESSION) {
				pending = { kind: "new", planPath, model: picked.model };
				return { ...text("Approved. Implementation starts in a new session. Stop now and make no further tool calls."), terminate: true };
			}
			if (picked.action === HERE) {
				if (picked.model) {
					const error = await applyImplementationModel(ctx, picked.model);
					if (error) {
						ctx.ui.notify(error, "error");
						continue;
					}
				}
				leave(ctx);
				return text(
					`Plan approved. Write access is restored. Execute ${planPath} step by step and verify each step before the next. Where the plan conflicts with what you explored earlier, the plan wins. Where a <rule-reminder> conflicts with a literal in the plan, follow the rule, unless the plan names that rule and waives it with a reason.`,
				);
			}
			if (picked.action === REFINE) {
				const wish = await ctx.ui.editor("What should change in the plan?", "");
				if (!wish?.trim()) continue;
				heard(wish);
				return text(`The user wants changes before approving:\n${wish}\nUpdate the plan with edit, then call plan_submit again.`);
			}
			if (picked.action === SAVE) {
				pending = { kind: "exit", planPath };
				return {
					...text(`Plan saved: ${planPath}. The user implements it later with /implement ${planPath}. Stop now and make no further tool calls.`),
					terminate: true,
				};
			}
			if (picked.action === OPEN) {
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
			"Check the plan file. The first passing check runs every configured plan reviewer in parallel and returns their findings; the next call shows the plan to the user for approval.",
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
			let config: PlanConfig;
			let models: ModelChoice[] = [];
			try {
				const settings = SettingsManager.create(ctx.cwd, getAgentDir(), { projectTrusted: ctx.isProjectTrusted() });
				config = resolvePlanConfig(settings.getGlobalSettings());
				const scoped = ctx.scopedModels.map((entry) => ({
					provider: entry.model.provider,
					id: entry.model.id,
					...(entry.thinkingLevel !== undefined ? { thinkingLevel: entry.thinkingLevel } : {}),
				}));
				const registry: ModelLookup = {
					find: (provider, id) => {
						const model = ctx.modelRegistry.find(provider, id);
						return model ? { provider: model.provider, id: model.id } : undefined;
					},
					isAvailable: (provider, id) => {
						const model = ctx.modelRegistry.find(provider, id);
						return model ? ctx.modelRegistry.hasConfiguredAuth(model) : false;
					},
					available: () =>
						ctx.modelRegistry.getAvailable().map((model) => ({ provider: model.provider, id: model.id })),
				};
				models = implementationModels({
					defaultProvider: settings.getDefaultProvider(),
					defaultModel: settings.getDefaultModel(),
					enabledConfigured: (settings.getEnabledModels()?.length ?? 0) > 0,
					scoped,
					registry,
				});
			} catch (err) {
				return text(err instanceof Error ? err.message : String(err), true);
			}
			syncRequest(planPath);
			const result = checkPlan(
				fs.readFileSync(planPath, "utf8"),
				root,
				config.implementationReviewers.map((r) => r.name),
			);
			if (result.fails.length > 0) {
				const fix = `FAIL: ${result.fails.length} problems. Fix each one with edit, then call plan_submit again.`;
				return text([...result.fails, ...result.notes, fix].join("\n"));
			}
			if (!state.reviewed) {
				if (config.reviewers.length === 0) {
					state.reviewed = true;
					state.verdict = "skipped, none configured";
					persist();
				} else if (!ctx.tools.some((tool) => tool.name === "Agent")) {
					state.reviewed = true;
					state.verdict = "skipped, no Agent tool";
					persist();
				} else if (!ctx.tools.some((tool) => tool.name === "get_subagent_result")) {
					state.reviewed = true;
					state.verdict = "skipped, no get_subagent_result tool";
					persist();
				} else {
					const runs: PlanReviewRun[] = [];
					for (const name of config.reviewers) {
						const out = await ctx.executeTool("Agent", {
							subagent_type: name,
							description: "Review the plan",
							prompt: `The plan under review is the file ${planPath}. Read that file first: its text is the plan. The code it describes is in ${root}.`,
							run_in_background: true,
						});
						const reply = toolText(out.result.content);
						const id = reply.match(/^Agent ID: (\S+)$/m)?.[1];
						if (out.isError || !id || reply.startsWith("Note: Unknown agent type ")) {
							runs.push({ name, failed: true, body: reply });
						} else {
							runs.push({ name, id, failed: false, body: "" });
						}
					}
					// Esc mid-review: leave reviewed false so the next plan_submit reviews again.
					if (signal?.aborted) return text(reviewSections(runs) || "Review interrupted.", true);
					for (const run of runs) {
						if (!run.id || run.failed) continue;
						const out = await ctx.executeTool("get_subagent_result", { agent_id: run.id, wait: true });
						const body = toolText(out.result.content);
						run.body = body;
						if (
							out.isError ||
							body.trimStart().startsWith("Agent not found:") ||
							/^Type: .*\| Status: (error|stopped|aborted)\b/m.test(body)
						) {
							run.failed = true;
						}
					}
					if (signal?.aborted) return text(reviewSections(runs) || "Review interrupted.", true);
					state.reviewed = true;
					state.verdict = runs
						.map((run) => `${run.name}: ${run.failed ? "failed" : (run.body.match(VERDICT)?.[1] ?? "no verdict line")}`)
						.join(" | ");
					persist();
					const failedAll = runs.every((run) => run.failed);
					return text(
						`${reviewSections(runs)}\n\n${failedAll ? "Call plan_submit again: the plan goes to the user marked as unreviewed." : AFTER_REVIEW}`,
					);
				}
			}
			if (!ctx.hasUI) return { ...text(`Plan ready: ${planPath}\nReview: ${state.verdict}`), terminate: true };
			return approval(ctx, planPath, result.notes.length, models);
		},
	});

	pi.on("agent_settled", async (event, ctx) => {
		if (!pending) return;
		const next = pending;
		pending = undefined;
		if (next.kind === "new" && event.aborted) {
			queuedModel = undefined;
			ctx.ui.notify(`Plan approved, run aborted. Start it with /implement ${next.planPath}`, "warning");
			return;
		}
		if (next.kind === "new") {
			queuedModel = next.model;
			pi.sendUserMessage(`/implement ${next.planPath}`, { expandPromptTemplates: true });
			return;
		}
		ctx.ui.notify(`Plan saved: ${next.planPath}`, "info");
		ctx.shutdown();
	});

	pi.registerCommand("implement", {
		description: "Implement a plan file, in a new session unless this one has no messages yet",
		handler: async (args, ctx) => {
			const requestedModel = queuedModel;
			queuedModel = undefined;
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
				if (requestedModel) {
					const error = await applyImplementationModel(ctx, requestedModel);
					if (error) ctx.ui.notify(`${error} Continuing with the current model.`, "warning");
				}
				if (state.enabled) leave(ctx);
				pi.setSessionName(title);
				pi.sendUserMessage(message);
				return;
			}
			handoff[HANDOFF_KEY] = { title, ...(requestedModel ? { model: requestedModel } : {}) };
			// After the switch the captured pi and ctx are stale: send only through the replacement context.
			const result = await ctx.newSession({
				parentSession: ctx.sessionManager.getSessionFile(),
				withSession: async (replaced) => {
					await replaced.sendUserMessage(message);
				},
			});
			if (result.cancelled) delete handoff[HANDOFF_KEY];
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
					: "Plan mode: there is no plan file yet. plan_start creates the only file you may write, once the user has answered your step 2 reply.",
			};
		}
		if (event.toolName === "bash") {
			const reason = bashBlockReason(String((event.input as { command?: unknown }).command ?? ""));
			if (reason) return { block: true, reason };
		}
	});

	pi.on("tool_result", async (event) => {
		if (!state.enabled || event.toolName !== "ask_user_question" || event.isError) return;
		// a declined questionnaire is no answer: answerText is empty for it and heard drops it
		heard(answerText(toolText(event.content)));
	});

	pi.on("before_agent_start", async (event) => {
		if (!state.enabled || event.messageType !== "user") return;
		heard(event.prompt);
		if (!needFull) return;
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
