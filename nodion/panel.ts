// The /nodion overlay: a static informational card with a 30-second redraw for countdowns.
import {
	matchesKey,
	truncateToWidth,
	visibleWidth,
	type Component,
	type TUI,
} from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { renderPlanPanel, type PlanView } from "./plan.ts";

export class PlanPanel implements Component {
	private view: PlanView;
	private refreshing = false;
	private closed = false;
	private readonly tui: TUI;
	private readonly theme: Theme;
	private readonly refresh: () => Promise<PlanView>;
	private readonly done: () => void;
	private timer: NodeJS.Timeout | undefined;

	constructor(
		tui: TUI,
		theme: Theme,
		initial: PlanView,
		refresh: () => Promise<PlanView>,
		done: () => void,
	) {
		this.tui = tui;
		this.theme = theme;
		this.view = initial;
		this.refresh = refresh;
		this.done = done;
		this.timer = setInterval(() => {
			if (!this.closed) this.tui.requestRender();
		}, 30_000);
		void this.reload();
	}

	render(width: number): string[] {
		return renderPlanPanel(this.view, width, new Date(), {
			fg: (token, text) => this.theme.fg(token, text),
			bold: (text) => this.theme.bold(text),
			width: (text) => visibleWidth(text),
		}).map((line) => truncateToWidth(line, width, "…"));
	}

	handleInput(data: string): void {
		if (matchesKey(data, "escape") || matchesKey(data, "ctrl+c")) {
			this.dispose();
			this.done();
			return;
		}
		if (matchesKey(data, "r") && !this.refreshing) void this.reload();
	}

	invalidate(): void {}

	dispose(): void {
		this.closed = true;
		if (this.timer !== undefined) {
			clearInterval(this.timer);
			this.timer = undefined;
		}
	}

	private async reload(): Promise<void> {
		if (this.refreshing || this.closed) return;
		this.refreshing = true;
		this.view = { ...this.view, error: undefined, loading: true };
		this.tui.requestRender();
		try {
			const view = await this.refresh();
			if (!this.closed) this.view = view;
		} catch (error) {
			if (!this.closed) {
				this.view = { ...this.view, error: error instanceof Error ? error.message : String(error), loading: false };
			}
		} finally {
			this.refreshing = false;
			if (!this.closed) this.tui.requestRender();
		}
	}
}
