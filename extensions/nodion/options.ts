// The `nodion` section of the global settings.json, read once when the extension loads.
import { isProviderSort, PROVIDER_SORTS, type ProviderRouting, type ProviderSort } from "./routing.ts";

export interface NodionOptions {
	codingPlanOnly: boolean;
	routing?: ProviderRouting;
}

export interface ResolvedNodionOptions {
	options: NodionOptions;
	warnings: string[];
}

const DEFAULT_OPTIONS: NodionOptions = { codingPlanOnly: false };

/** Trimmed, de-duplicated provider ids, or undefined when the value is not a usable list. */
function parseProviderList(value: unknown): string[] | undefined {
	if (!Array.isArray(value)) return undefined;
	if (!value.every((entry) => typeof entry === "string" && entry.trim().length > 0)) return undefined;
	return [...new Set(value.map((entry) => (entry as string).trim()))];
}

/** Nodion's optional routing object, with every unusable knob left out and named in a warning. */
function parseProviderRouting(value: unknown): { routing?: ProviderRouting; warnings: string[] } {
	if (value === undefined) return { warnings: [] };
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return { warnings: ['settings.json: "nodion.provider" must be an object; sending no provider routing.'] };
	}
	const provider = value as Record<string, unknown>;
	const warnings: string[] = [];
	const routing: { only?: string[]; ignore?: string[]; sort?: ProviderSort; allow_fallbacks?: boolean } = {};

	if ("only" in provider) {
		const only = parseProviderList(provider.only);
		if (only === undefined) warnings.push('settings.json: "nodion.provider.only" must be an array of provider ids; ignoring it.');
		else if (only.length > 0) routing.only = only;
	}
	if ("ignore" in provider) {
		const ignore = parseProviderList(provider.ignore);
		if (ignore === undefined) warnings.push('settings.json: "nodion.provider.ignore" must be an array of provider ids; ignoring it.');
		else if (ignore.length > 0) routing.ignore = ignore;
	}
	if ("sort" in provider) {
		if (isProviderSort(provider.sort)) routing.sort = provider.sort;
		else warnings.push(`settings.json: "nodion.provider.sort" must be one of ${PROVIDER_SORTS.join(", ")}; ignoring it.`);
	}
	if ("allow_fallbacks" in provider) {
		if (typeof provider.allow_fallbacks === "boolean") routing.allow_fallbacks = provider.allow_fallbacks;
		else warnings.push('settings.json: "nodion.provider.allow_fallbacks" must be a boolean; ignoring it.');
	}

	return Object.keys(routing).length === 0 ? { warnings } : { routing, warnings };
}

/** Coding-plan switch and routing preferences; broken values fall back and carry a warning. */
export function resolveOptions(settings: unknown): ResolvedNodionOptions {
	if (typeof settings !== "object" || settings === null || Array.isArray(settings)) {
		return { options: { ...DEFAULT_OPTIONS }, warnings: [] };
	}
	const section = "nodion" in settings ? settings.nodion : undefined;
	if (section === undefined) return { options: { ...DEFAULT_OPTIONS }, warnings: [] };
	if (typeof section !== "object" || section === null || Array.isArray(section)) {
		return {
			options: { ...DEFAULT_OPTIONS },
			warnings: ['settings.json: "nodion" must be an object; showing all Nodion models.'],
		};
	}

	const warnings: string[] = [];
	let codingPlanOnly = DEFAULT_OPTIONS.codingPlanOnly;
	const codingPlanValue = "coding_plan_only" in section ? section.coding_plan_only : undefined;
	if (codingPlanValue !== undefined) {
		if (typeof codingPlanValue === "boolean") codingPlanOnly = codingPlanValue;
		else warnings.push('settings.json: "nodion.coding_plan_only" must be a boolean; showing all Nodion models.');
	}

	const parsed = parseProviderRouting("provider" in section ? section.provider : undefined);
	warnings.push(...parsed.warnings);

	return {
		options: parsed.routing === undefined ? { codingPlanOnly } : { codingPlanOnly, routing: parsed.routing },
		warnings,
	};
}
