import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { rgbColor, styleText, truncateToWidth, visibleWidth, type Component, type TUI } from "@earendil-works/pi-tui";
import type { Achievement } from "../core/types.ts";
import { HOLD_MS, TICK_MS, bandFrame, tierOf, type Paint } from "./frames.ts";
import { createQueue, type Queue } from "./queue.ts";

const KEY = "achievements";

function bandWidget(a: Achievement) {
	return (tui: TUI, theme: Theme): Component & { dispose(): void } => {
		const mode = theme.getColorMode();
		const paint: Paint = (rgb, text, style) => styleText(text, { ...style, fg: rgb ? rgbColor(...rgb) : undefined }, mode);
		let tick = 0;
		const timer = setInterval(() => {
			tick++;
			tui.requestRender();
		}, TICK_MS);
		timer.unref();
		return {
			render: (width) => bandFrame({ a, width, tick, paint, vw: visibleWidth, cut: (s, w) => truncateToWidth(s, w, "…") }),
			invalidate() {},
			dispose: () => clearInterval(timer),
		};
	};
}

export function createBand(ctx: ExtensionContext): Queue<Achievement> {
	return createQueue<Achievement>({
		hold: (a) => HOLD_MS[tierOf(a)],
		show(a) {
			try {
				ctx.ui.setWidget(KEY, a ? bandWidget(a) : undefined, { placement: "aboveEditor" });
			} catch {
				// called from a timer after the session ended; the widget is already gone
			}
		},
	});
}
