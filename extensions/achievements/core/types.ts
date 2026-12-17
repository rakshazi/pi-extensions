export type Rarity = "common" | "rare" | "epic" | "legendary";
export type Visibility = "visible" | "hinted" | "secret";
export type Category = "first-steps" | "craft" | "shipping" | "quality" | "sessions" | "style" | "meta" | "roasts";

export type Pool = "core" | "secret" | "hinted" | "legendary" | "common" | "rare" | "epic" | Category;

export type Rule =
	| { fact: string; scope: "life" | "session"; gte: number }
	| { any: string[]; gte: number }
	| { meta: "count"; of: Pool; gte: number }
	| { meta: "all"; of?: Category }
	| { meta: "each"; by: "category" | "rarity"; gte: number }
	| { meta: "window"; span: "day" | "session" | "signal"; gte: number }
	| { meta: "streak"; gte: number }
	| { meta: "span"; days: number };

export interface Achievement {
	id: string;
	title: string;
	category: Category;
	rarity: Rarity;
	visibility: Visibility;
	description: string;
	clue?: string;
	flavor: string;
	roast?: true;
	rule: Rule;
}

export type Signal =
	| { kind: "prompt"; text: string; images: number; streaming?: "steer" | "followUp" }
	| {
			kind: "tool"; name: string; ok: boolean; ms?: number; command?: string; path?: string; output?: string;
			added?: string; edits?: number; paged?: boolean; background?: boolean; reviewer?: boolean;
	  }
	| { kind: "ubash"; command: string }
	| {
			kind: "turn"; tools: number; text: string; thinking: number; stop: string;
			usage?: { input: number; output: number; cacheRead: number; cost: number }; contextPct?: number;
	  }
	| { kind: "settled"; aborted: boolean }
	| { kind: "shutdown" }
	| { kind: "start"; reason: "startup" | "new" | "resume" | "fork" | "reload" }
	| { kind: "compact"; reason: "manual" | "threshold" | "overflow" }
	| { kind: "compact-failed" }
	| { kind: "fork" }
	| { kind: "tree" }
	| { kind: "model"; id: string }
	| { kind: "thinking"; level: string }
	| { kind: "mcp" }
	| { kind: "ui"; what: UiEvent };

export type UiEvent = "browser" | "tour" | "bottom" | "demo" | "demo-all" | "note";

export interface Unlock {
	id: string;
	at: number;
}
