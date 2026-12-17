import type { Signal, UiEvent } from "../types.ts";
import type { Ctx } from "./ctx.ts";

const UI: Record<UiEvent, string> = {
	browser: "browser.open", tour: "browser.tour", bottom: "browser.bottom", demo: "demo", "demo-all": "demo.all", note: "note.sent",
};

export const LIFE_SEQ = [
	"session.resume", "session.new", "session.reload", "compact.manual", "compact.overflow", "compact.failed",
	"think.switch", "think.max", "think.off", "model.back", "mcp.change", ...Object.values(UI),
];

type Life = Extract<Signal, { kind: "start" | "compact" | "compact-failed" | "fork" | "tree" | "model" | "thinking" | "mcp" | "ui" }>;

export function life(signal: Life, c: Ctx): void {
	const { s, add } = c;
	switch (signal.kind) {
		case "start":
			if (["resume", "new", "reload"].includes(signal.reason)) add(`session.${signal.reason}`);
			break;
		case "compact":
			add("compact");
			if (signal.reason !== "threshold") add(`compact.${signal.reason}`);
			break;
		case "compact-failed":
			add("compact.failed");
			break;
		case "fork":
		case "tree":
			add(signal.kind);
			break;
		case "model":
			add("model.switch");
			s.models = [...s.models, signal.id].slice(-3);
			if (s.models.length === 3 && s.models[0] === s.models[2]) add("model.back");
			break;
		case "thinking":
			add("think.switch");
			if (/max|xhigh/.test(signal.level)) add("think.max");
			if (/off|none|minimal/.test(signal.level)) add("think.off");
			break;
		case "mcp":
			add("mcp.change");
			break;
		case "ui":
			add(UI[signal.what]);
			if (signal.what === "note") s.told = true;
			break;
	}
}
