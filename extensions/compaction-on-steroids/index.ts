import * as path from "node:path";

import {
	compact,
	type ExtensionAPI,
	type ExtensionContext,
	generateBranchSummary,
	getAgentDir,
	SettingsManager,
} from "@earendil-works/pi-coding-agent";

import { type LoadedConfig, loadConfig, type ThinkingLevel } from "./config.ts";
import { DEFAULT_MASK_SETTINGS } from "./mask.ts";
import { createNotesHooks, type NotesHooks } from "./notes-hooks.ts";
import { type ContextLike, replaceLeadingSystemMessage } from "./prompt.ts";
import { type CompactFn, type RunnerAuth, runCustomCompaction } from "./runner.ts";

let loaded: LoadedConfig | undefined;
let notesHooks: NotesHooks | undefined;

type RegisteredModel = NonNullable<ExtensionContext["model"]>;
type AuthResult = { ok: true; auth: RunnerAuth } | { ok: false; error: string };

function notify(ctx: ExtensionContext, message: string, type: "info" | "warning" | "error" = "warning"): void {
	try {
		ctx.ui.notify(message, type);
	} catch {
		// A session without a UI cannot show the warning.
	}
}

function reload(ctx: ExtensionContext): LoadedConfig {
	try {
		const settings = SettingsManager.create(ctx.cwd, getAgentDir(), {
			projectTrusted: ctx.isProjectTrusted(),
		}).getGlobalSettings();
		return loadConfig(settings, getAgentDir(), path.join(import.meta.dirname, "prompts"));
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return {
			prompts: {},
			model: {},
			mask: DEFAULT_MASK_SETTINGS,
			notes: {},
			warnings: [`compaction-on-steroids: could not read settings.json (${message}); using Pi's built-in prompts.`],
			hasAnyPrompt: false,
			hasTakeover: false,
		};
	}
}

function retryPolicy(ctx: ExtensionContext): unknown {
	try {
		return SettingsManager.create(ctx.cwd, getAgentDir(), { projectTrusted: ctx.isProjectTrusted() }).getRetrySettings();
	} catch {
		return undefined;
	}
}

async function requestAuth(ctx: ExtensionContext, model: RegisteredModel): Promise<AuthResult> {
	try {
		const resolved = await ctx.modelRegistry.getApiKeyAndHeaders(model);
		if (!resolved.ok) return { ok: false, error: resolved.error };
		const headers: Record<string, string> = {};
		for (const [name, value] of Object.entries(resolved.headers ?? {})) {
			if (typeof value === "string") headers[name] = value;
		}
		return { ok: true, auth: { apiKey: resolved.apiKey, headers, env: resolved.env } };
	} catch (error) {
		return { ok: false, error: error instanceof Error ? error.message : String(error) };
	}
}

async function selectModel(
	ctx: ExtensionContext,
	config: LoadedConfig,
): Promise<{ model: unknown; auth: RunnerAuth; thinkingLevel?: ThinkingLevel } | undefined> {
	if (config.model.model) {
		const reference = config.model.model;
		const separator = reference.indexOf("/");
		const provider = separator > 0 ? reference.slice(0, separator).trim() : "";
		const modelId = separator > 0 ? reference.slice(separator + 1).trim() : "";
		const custom = provider && modelId ? ctx.modelRegistry.find(provider, modelId) : undefined;
		if (!custom) {
			notify(ctx, `compaction-on-steroids: model "${reference}" is not in the registry; using the active model.`, "warning");
		} else {
			const auth = await requestAuth(ctx, custom);
			if (auth.ok) return { model: custom, auth: auth.auth, thinkingLevel: config.model.thinkingLevel };
			notify(
				ctx,
				`compaction-on-steroids: authentication failed for "${reference}": ${auth.error}; using the active model.`,
				"warning",
			);
		}
	}

	const active = ctx.model;
	if (!active) {
		notify(ctx, "compaction-on-steroids: no active model is available; using Pi's built-in compaction.", "warning");
		return undefined;
	}
	const auth = await requestAuth(ctx, active);
	if (!auth.ok) {
		notify(
			ctx,
			`compaction-on-steroids: authentication failed for the active model "${active.provider}/${active.id}": ${auth.error}; using Pi's built-in compaction.`,
			"warning",
		);
		return undefined;
	}
	return { model: active, auth: auth.auth, thinkingLevel: config.model.thinkingLevel };
}

function restorePreviousFileOperations(
	preparation: { fileOps: { read: Set<string>; edited: Set<string> } },
	branchEntries: Array<{ type: string; details?: unknown }>,
): void {
	for (let i = branchEntries.length - 1; i >= 0; i--) {
		const entry = branchEntries[i];
		if (entry.type !== "compaction") continue;
		const details = entry.details;
		if (typeof details !== "object" || details === null) return;
		if ("readFiles" in details && Array.isArray(details.readFiles)) {
			for (const file of details.readFiles) {
				if (typeof file === "string") preparation.fileOps.read.add(file);
			}
		}
		if ("modifiedFiles" in details && Array.isArray(details.modifiedFiles)) {
			for (const file of details.modifiedFiles) {
				if (typeof file === "string") preparation.fileOps.edited.add(file);
			}
		}
		return;
	}
}

export default function compactionPrompts(pi: ExtensionAPI): void {
	pi.on("session_start", (_event, ctx) => {
		const config = reload(ctx);
		loaded = config;
		notesHooks =
			config.notes.thresholdPercent === undefined
				? undefined
				: createNotesHooks({
						thresholdPercent: config.notes.thresholdPercent,
						agentDir: getAgentDir(),
						sessionId: ctx.sessionManager.getSessionId(),
						notify: (hookCtx, message) => notify(hookCtx as ExtensionContext, message, "warning"),
						sendMessage: (message) => pi.sendMessage(message, { triggerTurn: false }),
					});
		for (const warning of config.warnings) notify(ctx, warning, "warning");
	});

	pi.on("context", (event, ctx) => {
		if (!notesHooks) return undefined;
		try {
			return notesHooks.onContext(event, ctx);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			notify(
				ctx,
				`compaction-on-steroids: could not create context notes file (${message}); no reminder sent this cycle.`,
				"warning",
			);
			return undefined;
		}
	});

	pi.on("turn_end", (_event, ctx) => {
		if (!notesHooks) return;
		try {
			notesHooks.onTurnEnd(ctx);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			notify(
				ctx,
				`compaction-on-steroids: could not create context notes file (${message}); no reminder sent this cycle.`,
				"warning",
			);
		}
	});

	pi.on("session_before_compact", async (event, ctx) => {
		const config = loaded ?? reload(ctx);
		if (!config.hasTakeover) return;
		const selected = await selectModel(ctx, config);
		if (!selected) return;
		restorePreviousFileOperations(event.preparation, event.branchEntries);
		const result = await runCustomCompaction({
			preparation: event.preparation,
			customInstructions: event.customInstructions,
			signal: event.signal,
			model: selected.model,
			auth: selected.auth,
			thinkingLevel: selected.thinkingLevel,
			retry: retryPolicy(ctx),
			prompts: config.prompts,
			mask: config.mask,
			compactFn: compact as CompactFn,
			streamSimple: (model, context, options) =>
				ctx.modelRegistry.streamSimple(model as never, context as never, options as never),
			warn: (message) => notify(ctx, message, "warning"),
			info: (message) => notify(ctx, message, "info"),
			sessionName: ctx.sessionManager.getSessionName(),
		});
		if (!result) return undefined;
		if (notesHooks) result.summary = notesHooks.attachSummary(result.summary, ctx);
		return { compaction: result };
	});

	pi.on("session_compact", (event, ctx) => {
		notesHooks?.onCompact(event, ctx);
	});

	pi.on("session_before_tree", async (event, ctx) => {
		const config = loaded ?? reload(ctx);
		if (!event.preparation.userWantsSummary) return;
		if (event.preparation.entriesToSummarize.length === 0) return;
		const branchPrompt = config.prompts.branchSummary;
		const systemPrompt = config.prompts.system;
		if (!branchPrompt) return;

		const instructions = [branchPrompt.text, event.preparation.customInstructions]
			.filter((text): text is string => Boolean(text?.trim()))
			.join("\n\n");

		if (!systemPrompt) {
			return { customInstructions: instructions, replaceInstructions: true };
		}

		const model = ctx.model;
		if (!model) {
			notify(ctx, "compaction-on-steroids: no active model is available; using Pi's built-in branch summary.", "warning");
			return;
		}
		const auth = await requestAuth(ctx, model);
		if (!auth.ok) {
			notify(
				ctx,
				`compaction-on-steroids: authentication failed for the active model "${model.provider}/${model.id}": ${auth.error}; using Pi's built-in branch summary.`,
				"warning",
			);
			return;
		}

		const settings = SettingsManager.create(ctx.cwd, getAgentDir(), {
			projectTrusted: ctx.isProjectTrusted(),
		});
		const streamFn = async (requestModel: unknown, context: unknown, options: unknown) => {
			const rewritten = replaceLeadingSystemMessage(context as ContextLike, systemPrompt.text);
			if (!rewritten.replaced) {
				notify(
					ctx,
					"compaction-on-steroids: could not find the leading system message in the branch summary request; using Pi's built-in summarizer system prompt.",
					"warning",
				);
			}
			return ctx.modelRegistry.streamSimple(requestModel as never, rewritten.context as never, options as never);
		};

		const result = await generateBranchSummary(event.preparation.entriesToSummarize, {
			model,
			apiKey: auth.auth.apiKey,
			headers: auth.auth.headers,
			env: auth.auth.env,
			signal: event.signal,
			customInstructions: instructions,
			replaceInstructions: true,
			reserveTokens: settings.getBranchSummarySettings().reserveTokens,
			streamFn,
			retry: settings.getRetrySettings(),
		});
		if (result.aborted) return { cancel: true };
		if (result.error) {
			notify(
				ctx,
				`compaction-on-steroids: custom branch summary failed (${result.error}); using Pi's built-in branch summary.`,
				"warning",
			);
			return;
		}
		return {
			summary: {
				summary: result.summary ?? "No content to summarize",
				usage: result.usage,
				details: { readFiles: result.readFiles ?? [], modifiedFiles: result.modifiedFiles ?? [] },
			},
		};
	});
}
