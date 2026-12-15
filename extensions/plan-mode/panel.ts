import { Key, matchesKey, truncateToWidth, type Component, type TUI } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import {
	approvalKey,
	renderApprovalPanel,
	type ApprovalPanelView,
	type ApprovalResult,
	type ApprovalState,
	type PanelTheme,
} from "./approval.ts";
import type { ModelChoice } from "./models.ts";

export class ApprovalPanel implements Component {
	private state: ApprovalState;
	private readonly tui: TUI;
	private readonly theme: Theme;
	private readonly options: {
		title: string;
		actions: readonly string[];
		models: readonly ModelChoice[];
		initial: ApprovalState;
	};
	private readonly done: (result: ApprovalResult | undefined) => void;

	constructor(
		tui: TUI,
		theme: Theme,
		options: {
			title: string;
			actions: readonly string[];
			models: readonly ModelChoice[];
			initial: ApprovalState;
		},
		done: (result: ApprovalResult | undefined) => void,
	) {
		this.tui = tui;
		this.theme = theme;
		this.options = options;
		this.state = options.initial;
		this.done = done;
	}

	render(width: number): string[] {
		const view: ApprovalPanelView = {
			...this.state,
			title: this.options.title,
			actions: this.options.actions,
			models: this.options.models,
		};
		const panelTheme: PanelTheme = {
			accent: (text) => this.theme.fg("accent", text),
			bold: (text) => this.theme.bold(text),
			dim: (text) => this.theme.fg("dim", text),
			muted: (text) => this.theme.fg("muted", text),
			text: (text) => this.theme.fg("text", text),
		};
		return renderApprovalPanel(view, width, panelTheme).map((line) => truncateToWidth(line, width, "…"));
	}

	handleInput(data: string): void {
		let key: "up" | "down" | "left" | "right" | "enter" | "escape" | "m" | undefined;
		if (matchesKey(data, Key.up)) key = "up";
		else if (matchesKey(data, Key.down)) key = "down";
		else if (matchesKey(data, Key.left)) key = "left";
		else if (matchesKey(data, Key.right)) key = "right";
		else if (matchesKey(data, Key.enter)) key = "enter";
		else if (matchesKey(data, Key.escape)) key = "escape";
		else if (matchesKey(data, "m")) key = "m";
		if (!key) return;
		const step = approvalKey(this.state, key, this.options.models);
		this.state = step.state;
		if (step.cancelled) {
			this.done(undefined);
			return;
		}
		if (step.result) {
			this.done(step.result);
			return;
		}
		this.tui.requestRender();
	}

	invalidate(): void {}
}
