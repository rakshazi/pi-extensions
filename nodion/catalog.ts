// Nodion's OpenAI-compatible catalog as Pi models: prices scaled, coding_plan kept on each model.
import type { Api, Model } from "@earendil-works/pi-ai";

export const PROVIDER_ID = "nodion";
export const BASE_URL = "https://api.nodion.ai/v1";
export const API_KEY_ENV = "NODION_AI_KEY";

const MILLION = 1_000_000;
const DEFAULT_CONTEXT_WINDOW = 128_000;
const DEFAULT_MAX_TOKENS = 16_384;
const MODEL_LIST_TIMEOUT_MS = 15_000;

const EFFORT_LEVELS = ["minimal", "low", "medium", "high", "xhigh", "max"] as const;
const KNOWN_EFFORTS = new Set<string>(["none", ...EFFORT_LEVELS]);

/** A chat model plus Nodion's `coding_plan` flag, which travels with the persisted catalog. */
export type NodionModel = Model<"openai-completions"> & { readonly codingPlan: boolean };

/** The JSON fields the mapper reads; everything but the id is optional in Nodion's response. */
interface NodionModelEntry {
	id: string;
	name?: string;
	kind?: string;
	context_length?: number;
	max_output_length?: number;
	input_modalities?: string[];
	supported_features?: string[];
	reasoning_efforts?: string[];
	coding_plan?: boolean;
	is_ready?: boolean;
	max_images?: number;
	pricing?: {
		prompt?: string;
		completion?: string;
		input_cache_read?: string;
		input_cache_write?: string;
	};
}

/** What `fetchCatalog` needs: a base URL override, an optional key, and a way to stop. */
export interface CatalogRequest {
	baseUrl?: string;
	credential?: { type?: "api_key" | "oauth"; key?: string };
	signal: AbortSignal;
}

/** A finite integer above zero, or undefined for anything else. */
function positiveInt(value: unknown): number | undefined {
	if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
	const integer = Math.trunc(value);
	return integer > 0 ? integer : undefined;
}

/** Per-token string to USD per million, rounded to six decimals; missing, non-finite or negative is 0. */
function usdPerMillion(value: unknown): number {
	const perToken = typeof value === "number" || typeof value === "string" ? Number(value) : Number.NaN;
	if (!Number.isFinite(perToken) || perToken < 0) return 0;
	return Math.round(perToken * MILLION * MILLION) / MILLION;
}

type ThinkingConfig = Pick<NodionModel, "reasoning" | "thinkingLevelMap"> & { supportsReasoningEffort: boolean };

/** A listed effort set is the authority: "off" exists only where Nodion accepts "none". */
function thinkingConfig(entry: NodionModelEntry): ThinkingConfig {
	const features = Array.isArray(entry.supported_features) ? entry.supported_features : [];
	const efforts = Array.isArray(entry.reasoning_efforts) ? entry.reasoning_efforts : [];
	const listed = efforts.filter((effort) => typeof effort === "string" && KNOWN_EFFORTS.has(effort));
	if (listed.length > 0) {
		const map: NonNullable<NodionModel["thinkingLevelMap"]> = {
			off: listed.includes("none") ? "none" : null,
			minimal: listed.includes("minimal") ? "minimal" : null,
			low: listed.includes("low") ? "low" : null,
			medium: listed.includes("medium") ? "medium" : null,
			high: listed.includes("high") ? "high" : null,
			xhigh: listed.includes("xhigh") ? "xhigh" : null,
			max: listed.includes("max") ? "max" : null,
		};
		return { reasoning: true, supportsReasoningEffort: true, thinkingLevelMap: map };
	}
	if (features.includes("reasoning")) {
		// No stages: "medium" stays unset as the model default, every other level is refused.
		return {
			reasoning: true,
			supportsReasoningEffort: false,
			thinkingLevelMap: { off: null, minimal: null, low: null, high: null },
		};
	}
	return { reasoning: false, supportsReasoningEffort: false };
}

/** One entry, or undefined when it is not a ready chat model with an id. */
function toModel(value: unknown): NodionModel | undefined {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
	// The cast only names the response shape; every field read below is re-checked before use.
	const entry = value as NodionModelEntry;
	if (typeof entry.id !== "string" || entry.id.trim().length === 0) return undefined;
	if (entry.kind !== undefined && entry.kind !== "chat") return undefined;
	// Nodion documents is_ready: false as no healthy route right now, and keeps the model listed.
	if (entry.is_ready === false) return undefined;

	const name = typeof entry.name === "string" ? entry.name.trim() : "";
	const contextWindow = positiveInt(entry.context_length) ?? DEFAULT_CONTEXT_WINDOW;
	const maxTokens = Math.min(positiveInt(entry.max_output_length) ?? DEFAULT_MAX_TOKENS, contextWindow);

	// `video` and `file` have no Pi input kind, so they are dropped rather than guessed at.
	const acceptsImages = Array.isArray(entry.input_modalities) && entry.input_modalities.includes("image");
	const maxImages = positiveInt(entry.max_images);
	const pricing = entry.pricing ?? {};
	const thinking = thinkingConfig(entry);

	return {
		id: entry.id,
		name: name || entry.id,
		api: "openai-completions",
		provider: PROVIDER_ID,
		baseUrl: BASE_URL,
		input: acceptsImages ? ["text", "image"] : ["text"],
		...(acceptsImages && maxImages ? { inputLimits: { images: { maxPerMessage: maxImages } } } : {}),
		cost: {
			input: usdPerMillion(pricing.prompt),
			output: usdPerMillion(pricing.completion),
			cacheRead: usdPerMillion(pricing.input_cache_read),
			cacheWrite: usdPerMillion(pricing.input_cache_write),
		},
		reasoning: thinking.reasoning,
		...(thinking.thinkingLevelMap ? { thinkingLevelMap: thinking.thinkingLevelMap } : {}),
		contextWindow,
		maxTokens,
		compat: {
			// max_tokens per Nodion's curl example; no store; plain system role; usage in the stream.
			thinkingFormat: "openai",
			supportsReasoningEffort: thinking.supportsReasoningEffort,
			maxTokensField: "max_tokens",
			supportsStore: false,
			supportsDeveloperRole: false,
			supportsUsageInStreaming: true,
			supportsLongCacheRetention: false,
		},
		codingPlan: entry.coding_plan === true,
	};
}

/** The `data` array of `GET /v1/models`, mapped to chat models sorted by display name. */
export function parseCatalog(entries: unknown): NodionModel[] {
	if (!Array.isArray(entries)) throw new Error("Invalid Nodion model list response");
	const models: NodionModel[] = [];
	for (const value of entries) {
		const model = toModel(value);
		if (model) models.push(model);
	}
	return models.sort((a, b) => a.name.localeCompare(b.name));
}

/** Fetches and maps the live catalog; an aborted or failed request persists nothing. */
export async function fetchCatalog(request: CatalogRequest, fetchImpl: typeof fetch = fetch): Promise<NodionModel[]> {
	const baseUrl = (request.baseUrl ?? BASE_URL).replace(/\/+$/, "");
	const headers: Record<string, string> = { accept: "application/json" };
	const key = request.credential?.key;
	if (typeof key === "string" && key.length > 0) headers.authorization = `Bearer ${key}`;

	const response = await fetchImpl(`${baseUrl}/models`, {
		headers,
		signal: AbortSignal.any([request.signal, AbortSignal.timeout(MODEL_LIST_TIMEOUT_MS)]),
	});
	if (!response.ok) throw new Error(`Nodion model list request failed: HTTP ${response.status}`);

	let payload: unknown;
	try {
		payload = await response.json();
	} catch {
		throw new Error("Nodion model list response is not JSON");
	}

	const models = parseCatalog(
		typeof payload === "object" && payload !== null && "data" in payload ? payload.data : undefined,
	);
	// Pi keeps the previous catalog when a fetch throws, which beats persisting an empty one.
	if (models.length === 0) throw new Error("Nodion catalog has no chat models");
	return models;
}

function isCodingPlanModel(model: unknown): model is NodionModel {
	if (typeof model !== "object" || model === null) return false;
	return "codingPlan" in model && typeof model.codingPlan === "boolean";
}

/** Keeps `codingPlan` models; a catalog with no flag on any model is returned whole (fail-open). */
export function onlyCodingPlanModels<T extends Model<Api>>(models: readonly T[]): T[] {
	const tagged = models.filter((model) => isCodingPlanModel(model));
	if (tagged.length === 0) return [...models];
	return tagged.filter((model) => isCodingPlanModel(model) && model.codingPlan);
}
