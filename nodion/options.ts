// The `nodion` section of the global settings.json, read once when the extension loads.
export interface NodionOptions {
	codingPlanOnly: boolean;
}

export interface ResolvedNodionOptions {
	options: NodionOptions;
	warning?: string;
}

const DEFAULT_OPTIONS: NodionOptions = { codingPlanOnly: false };

/** The coding-plan switch, defaulting to every model and naming a broken value instead of guessing. */
export function resolveOptions(settings: unknown): ResolvedNodionOptions {
	if (typeof settings !== "object" || settings === null || Array.isArray(settings)) {
		return { options: { ...DEFAULT_OPTIONS } };
	}
	const section = "nodion" in settings ? settings.nodion : undefined;
	if (section === undefined) return { options: { ...DEFAULT_OPTIONS } };
	if (typeof section !== "object" || section === null || Array.isArray(section)) {
		return {
			options: { ...DEFAULT_OPTIONS },
			warning: 'settings.json: "nodion" must be an object; showing all Nodion models.',
		};
	}
	const value = "coding_plan_only" in section ? section.coding_plan_only : undefined;
	if (value === undefined) return { options: { ...DEFAULT_OPTIONS } };
	if (typeof value !== "boolean") {
		return {
			options: { ...DEFAULT_OPTIONS },
			warning: 'settings.json: "nodion.coding_plan_only" must be a boolean; showing all Nodion models.',
		};
	}
	return { options: { codingPlanOnly: value } };
}
