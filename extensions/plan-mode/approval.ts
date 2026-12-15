import { modelLabel, type ModelChoice } from "./models.ts";

export const NEW_SESSION = "Approve and implement in new session";
export const HERE = "Approve and implement here";
export const REFINE = "Refine";
export const SAVE = "Save plan and exit";
export const OPEN = "Open plan in editor";
export const CHANGE_MODEL = "Change model...";
export const APPROVAL_ACTIONS: readonly string[] = [NEW_SESSION, HERE, REFINE, SAVE, OPEN];
export const MODEL_MENU_TITLE = "Model that executes the plan";
export const CLOSED_HINT = "↑↓ actions · Enter select · Esc cancel";
export const CLOSED_MODEL_HINT = "↑↓ actions · Enter select · ←→ model · m model list · Esc cancel";
export const MODEL_MENU_HINT = "↑↓ choose · Enter select · Esc back";

export interface ApprovalState {
	actionIndex: number;
	modelIndex: number;
	menuOpen: boolean;
}

export type ApprovalKey = "up" | "down" | "left" | "right" | "enter" | "escape" | "m";

export interface ApprovalResult {
	action: string;
	model: ModelChoice | undefined;
}

export interface ApprovalStep {
	state: ApprovalState;
	result?: ApprovalResult;
	cancelled?: boolean;
}

export function initialApprovalState(models: readonly ModelChoice[]): ApprovalState {
	const index = models.findIndex((model) => model.default);
	return { actionIndex: 0, modelIndex: index >= 0 ? index : 0, menuOpen: false };
}

export function approvalKey(state: ApprovalState, key: ApprovalKey, models: readonly ModelChoice[]): ApprovalStep {
	if (state.menuOpen) {
		if (key === "up") return { state: { ...state, modelIndex: Math.max(0, state.modelIndex - 1) } };
		if (key === "down") {
			return { state: { ...state, modelIndex: Math.min(Math.max(0, models.length - 1), state.modelIndex + 1) } };
		}
		if (key === "enter" || key === "escape") return { state: { ...state, menuOpen: false } };
		return { state: { ...state } };
	}
	if (key === "up") return { state: { ...state, actionIndex: Math.max(0, state.actionIndex - 1) } };
	if (key === "down") {
		return { state: { ...state, actionIndex: Math.min(APPROVAL_ACTIONS.length - 1, state.actionIndex + 1) } };
	}
	if (key === "left" || key === "right") {
		if (models.length < 2) return { state: { ...state } };
		const modelIndex =
			key === "right" ? (state.modelIndex + 1) % models.length : (state.modelIndex - 1 + models.length) % models.length;
		return { state: { ...state, modelIndex } };
	}
	if (key === "m") {
		if (models.length < 2) return { state: { ...state } };
		return { state: { ...state, menuOpen: true } };
	}
	if (key === "enter") {
		return {
			state: { ...state },
			result: { action: APPROVAL_ACTIONS[state.actionIndex], model: models[state.modelIndex] },
		};
	}
	if (key === "escape") return { state: { ...state }, cancelled: true };
	return { state: { ...state } };
}

export interface ApprovalPanelView extends ApprovalState {
	title: string;
	actions: readonly string[];
	models: readonly ModelChoice[];
}

export interface PanelTheme {
	accent(text: string): string;
	bold(text: string): string;
	dim(text: string): string;
	muted(text: string): string;
	text(text: string): string;
}

export function renderApprovalPanel(view: ApprovalPanelView, width: number, theme: PanelTheme): string[] {
	if (width < 3) return [];
	const lines: string[] = [];
	lines.push(theme.dim("─".repeat(width)));
	lines.push(theme.bold(theme.accent(view.title)));
	lines.push("");
	view.actions.forEach((label, index) => {
		lines.push(index === view.actionIndex ? theme.accent("> " + label) : theme.text("  " + label));
	});
	if (view.models.length >= 2) {
		lines.push("");
		if (view.menuOpen) {
			lines.push(theme.muted(MODEL_MENU_TITLE));
			view.models.forEach((model, index) => {
				const marker = index === view.modelIndex ? "●" : "○";
				const row = `${marker} ${modelLabel(model)}`;
				lines.push(index === view.modelIndex ? theme.accent(row) : theme.text(row));
			});
			lines.push(theme.dim(MODEL_MENU_HINT));
		} else {
			const active = view.models[view.modelIndex] ?? view.models[0];
			lines.push(theme.muted("Model: ") + theme.accent(modelLabel(active)));
			lines.push(theme.dim(CLOSED_MODEL_HINT));
		}
	} else {
		lines.push("");
		lines.push(theme.dim(CLOSED_HINT));
	}
	lines.push(theme.dim("─".repeat(width)));
	return lines;
}
