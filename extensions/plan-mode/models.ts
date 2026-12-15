export type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

export interface ModelCandidate {
	provider: string;
	id: string;
	thinkingLevel?: ThinkingLevel;
}

export interface ModelChoice {
	provider: string;
	id: string;
	default: boolean;
	thinkingLevel?: ThinkingLevel;
}

export interface ModelLookup {
	find(provider: string, id: string): ModelCandidate | undefined;
	isAvailable(provider: string, id: string): boolean;
	available(): readonly ModelCandidate[];
}

export interface ImplementationModelInput {
	defaultProvider?: string;
	defaultModel?: string;
	scoped: readonly ModelCandidate[];
	enabledConfigured: boolean;
	registry: ModelLookup;
}

export function modelLabel(choice: { provider: string; id: string; default: boolean }): string {
	return `${choice.provider}/${choice.id}${choice.default ? " (default)" : ""}`;
}

export function buildModelChoices(defaultModel: ModelCandidate | undefined, enabled: readonly ModelCandidate[]): ModelChoice[] {
	const choices: ModelChoice[] = [];
	if (defaultModel) {
		choices.push({
			provider: defaultModel.provider,
			id: defaultModel.id,
			default: true,
			...(defaultModel.thinkingLevel !== undefined ? { thinkingLevel: defaultModel.thinkingLevel } : {}),
		});
	}
	for (const entry of enabled) {
		const existing = choices.find((choice) => choice.provider === entry.provider && choice.id === entry.id);
		if (existing) {
			if (existing.default && existing.thinkingLevel === undefined && entry.thinkingLevel !== undefined) {
				existing.thinkingLevel = entry.thinkingLevel;
			}
			continue;
		}
		choices.push({
			provider: entry.provider,
			id: entry.id,
			default: false,
			...(entry.thinkingLevel !== undefined ? { thinkingLevel: entry.thinkingLevel } : {}),
		});
	}
	return choices;
}

export function implementationModels(input: ImplementationModelInput): ModelChoice[] {
	const { defaultProvider, defaultModel, scoped, enabledConfigured, registry } = input;
	let defaultCandidate: ModelCandidate | undefined;
	if (defaultProvider && defaultModel) {
		const found = registry.find(defaultProvider, defaultModel);
		if (found && registry.isAvailable(defaultProvider, defaultModel)) defaultCandidate = found;
	}
	const enabled = scoped.length > 0 ? scoped : enabledConfigured ? [] : registry.available();
	return buildModelChoices(defaultCandidate, enabled);
}
