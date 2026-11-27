// Nodion provider registration: /login nodion or NODION_AI_KEY, live catalog, optional coding plan.
import { createProvider, envApiKeyAuth, type Model } from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/compat";
import { type ExtensionAPI, getAgentDir, SettingsManager } from "@earendil-works/pi-coding-agent";
import { API_KEY_ENV, BASE_URL, fetchCatalog, onlyCodingPlanModels, PROVIDER_ID } from "./catalog.ts";
import { resolveOptions } from "./options.ts";

export default function nodion(pi: ExtensionAPI): void {
	const loaded = resolveOptions(SettingsManager.create(process.cwd(), getAgentDir()).getGlobalSettings());
	const codingPlanOnly = loaded.options.codingPlanOnly;

	// The factory also runs without a UI, so a broken settings.json is reported at session start.
	if (loaded.warning) pi.on("session_start", (_event, ctx) => ctx.ui.notify(`nodion: ${loaded.warning}`, "warning"));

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
			api: openAICompletionsApi(),
		}),
	);
}
