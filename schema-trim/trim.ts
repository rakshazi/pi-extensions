export type Overrides = Record<string, string>;

type Tool = { name?: unknown; description?: unknown };
type Message = { role?: unknown; toolsAdded?: unknown };

/** Parses the config file body; a string result is the problem to show the user. */
export function parseOverrides(text: string): Overrides | string {
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch (error) {
		return `invalid JSON (${error instanceof Error ? error.message : String(error)})`;
	}
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return "expected an object of tool name to description";
	const overrides: Overrides = {};
	for (const [name, value] of Object.entries(raw)) {
		if (typeof value !== "string" || !value.trim()) return `"${name}" needs a non-empty string`;
		overrides[name] = value;
	}
	return overrides;
}

/** Swaps the description of every declared tool that has an override; hands back the same list when nothing changed. */
export function trimDescriptions<T>(messages: T[], overrides: Overrides): T[] {
	let changed = false;
	const out = messages.map((message) => {
		const { role, toolsAdded } = message as Message;
		if (role !== "system" || !Array.isArray(toolsAdded)) return message;
		let touched = false;
		const tools = toolsAdded.map((tool: Tool) => {
			if (typeof tool?.name !== "string" || !Object.hasOwn(overrides, tool.name)) return tool;
			const description = overrides[tool.name];
			if (description === tool.description) return tool;
			touched = true;
			return { ...tool, description };
		});
		if (!touched) return message;
		changed = true;
		return { ...message, toolsAdded: tools };
	});
	return changed ? out : messages;
}

/** Override names that match no registered tool: a typo, or a tool its extension renamed. */
export function unknownNames(overrides: Overrides, registered: string[]): string[] {
	const known = new Set(registered);
	return Object.keys(overrides).filter((name) => !known.has(name));
}
