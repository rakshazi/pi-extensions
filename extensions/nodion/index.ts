// Nodion provider registration: /login nodion or NODION_AI_KEY, live catalog, optional coding plan.
import { createProvider, envApiKeyAuth, type Model } from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/compat";
import {
	type ExtensionAPI,
	type ExtensionContext,
	getAgentDir,
	SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { API_KEY_ENV, BASE_URL, fetchCatalog, onlyCodingPlanModels, PROVIDER_ID } from "./catalog.ts";
import { resolveOptions } from "./options.ts";
import { withProviderRouting } from "./routing.ts";
import { PlanPanel } from "./panel.ts";
import { fetchPlan, NO_KEY_MESSAGE, renderFooter, type PlanView } from "./plan.ts";
import { createPlanState } from "./plan-state.ts";

const STATUS_KEY = "nodion-plan";
const POLL_INTERVAL_MS = 300_000;

let activeCtx: ExtensionContext | undefined;
let disposed = false;

/** The base URL Pi stamped on a Nodion model, so a models.json gateway override reaches the plan call. */
function planBaseUrl(ctx: ExtensionContext): string | undefined {
	if (ctx.model?.provider === PROVIDER_ID) return ctx.model.baseUrl;
	return ctx.modelRegistry.getAll().find((model) => model.provider === PROVIDER_ID)?.baseUrl;
}

function paint(ctx: ExtensionContext, provider = ctx.model?.provider): void {
	if (disposed || !ctx.hasUI) return;
	const { plan } = state.current();
	if (!plan || provider !== PROVIDER_ID) {
		ctx.ui.setStatus(STATUS_KEY, undefined);
		return;
	}
	ctx.ui.setStatus(STATUS_KEY, renderFooter(plan, { fg: (token, text) => ctx.ui.theme.fg(token, text) }));
}

const state = createPlanState({
	getApiKey: async () => activeCtx?.modelRegistry.getApiKeyForProvider(PROVIDER_ID),
	baseUrl: () => (activeCtx ? planBaseUrl(activeCtx) : undefined),
	fetchPlan: (request) => fetchPlan(request),
	onPublish: () => {
		if (activeCtx) paint(activeCtx);
	},
});

export default function nodion(pi: ExtensionAPI): void {
	const loaded = resolveOptions(SettingsManager.create(process.cwd(), getAgentDir()).getGlobalSettings());
	const codingPlanOnly = loaded.options.codingPlanOnly;

	// The factory also runs without a UI, so a broken settings.json is reported at session start.
	if (loaded.warnings.length > 0) {
		pi.on("session_start", (_event, ctx) => {
			for (const warning of loaded.warnings) ctx.ui.notify(`nodion: ${warning}`, "warning");
		});
	}

	pi.registerProvider(
		createProvider({
			id: PROVIDER_ID,
			name: "Nodion",
			baseUrl: BASE_URL,
			auth: { apiKey: envApiKeyAuth("Nodion API key", [API_KEY_ENV]) },
			// Empty on purpose: createProvider restores and persists the fetched catalog per provider.
			models: [],
			fetchModels: (context): Promise<Model<"openai-completions">[]> =>
				fetchCatalog({ baseUrl: context.baseUrl, credential: context.credential, signal: context.signal }),
			filterModels: (models) => (codingPlanOnly ? onlyCodingPlanModels(models) : models),
			api: withProviderRouting(openAICompletionsApi(), loaded.options.routing),
		}),
	);

	pi.on("session_start", (_event, ctx) => {
		disposed = false;
		activeCtx = ctx;
		state.reset();
		if (!ctx.hasUI) return;
		paint(ctx);
		if (ctx.model?.provider !== PROVIDER_ID) return;
		state.startPolling(POLL_INTERVAL_MS);
		void state.load(true);
	});

	pi.on("model_select", (event, ctx) => {
		activeCtx = ctx;
		if (!ctx.hasUI) return;
		paint(ctx, event.model.provider);
		if (event.model.provider !== PROVIDER_ID) {
			state.stopPolling();
			return;
		}
		state.startPolling(POLL_INTERVAL_MS);
		void state.load(false);
	});

	pi.on("agent_settled", (_event, ctx) => {
		activeCtx = ctx;
		if (!ctx.hasUI || ctx.model?.provider !== PROVIDER_ID) return;
		void state.load(false);
	});

	pi.on("session_shutdown", (_event, ctx) => {
		activeCtx = ctx;
		disposed = true;
		state.dispose();
		if (ctx.hasUI) ctx.ui.setStatus(STATUS_KEY, undefined);
	});

	pi.registerCommand("nodion", {
		description: "Show Nodion coding plan usage",
		handler: async (_args, ctx) => {
			if (ctx.mode !== "tui") {
				ctx.ui.notify("/nodion requires interactive mode", "error");
				return;
			}
			const apiKey = await ctx.modelRegistry.getApiKeyForProvider(PROVIDER_ID);
			if (!apiKey) {
				ctx.ui.notify(NO_KEY_MESSAGE, "warning");
				return;
			}
			activeCtx = ctx;
			const initial: PlanView = { ...state.current(), loading: true };
			await ctx.ui.custom<void>(
				(tui, theme, _keybindings, done) => new PlanPanel(tui, theme, initial, () => state.load(true), () => done()),
				{ overlay: true, overlayOptions: { width: 56, margin: 1, anchor: "center" } },
			);
		},
	});
}
