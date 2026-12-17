import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { matchesKey, rgbColor, styleText, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { Achievement } from "../core/types.ts";
import { GOLD, RARITY_RGB, TICK_MS, mix, type RGB, type Style } from "./frames.ts";

const CONFETTI = 40;
const CONFETTI_GLYPHS = ["✦", "✧", "*", "·", "°"];
const WHITE: RGB = [0xff, 0xff, 0xff];
const ORANGE = RARITY_RGB.legendary;
const MAX_HEIGHT = 24;
const TROPHY = [
	"  ___________  ",
	" '._==_==_=_.' ",
	" .-\\:      /-. ",
	"| (|:.     |) |",
	" '-|:.     |-' ",
	"   \\::.    /   ",
	"    '::. .'    ",
	"      ) (      ",
	"    _.' '._    ",
	"   `\"\"\"\"\"\"\"`   ",
];

interface Line {
	text: string;
	rgb: RGB;
	style?: Style;
}

interface Particle {
	x: number;
	y: number;
	speed: number;
	glyph: string;
	rgb: RGB;
}

const spawn = (top: boolean, height: number): Particle => ({
	x: Math.random(),
	y: top ? 0 : Math.random() * height,
	speed: 0.15 + Math.random() * 0.35,
	glyph: CONFETTI_GLYPHS[Math.floor(Math.random() * CONFETTI_GLYPHS.length)],
	rgb: [ORANGE, GOLD, WHITE][Math.floor(Math.random() * 3)],
});

export function showSplash(ctx: ExtensionContext, a: Achievement): Promise<void> {
	return ctx.ui.custom<void>(
		(tui, theme, _kb, done) => {
			const mode = theme.getColorMode();
			const paint = (rgb: RGB, text: string, style?: Style) => styleText(text, { ...style, fg: rgbColor(...rgb) }, mode);
			// the overlay is cut at 80% of the rows, which would take the hint and the bottom border first
			const height = Math.min(MAX_HEIGHT, Math.floor(tui.terminal.rows * 0.8));
			const particles = Array.from({ length: CONFETTI }, () => spawn(false, height));
			let tick = 0;
			const timer = setInterval(() => {
				tick++;
				for (const [i, p] of particles.entries()) {
					p.y += p.speed;
					if (p.y >= height) particles[i] = spawn(true, height);
				}
				tui.requestRender();
			}, TICK_MS);
			timer.unref();

			return {
				render(width: number): string[] {
					const inner = width - 2;
					const words: Line[] = [
						{ text: "L E G E N D A R Y", rgb: ORANGE, style: { bold: true } },
						{ text: a.title, rgb: ORANGE, style: { bold: true } },
						{ text: a.description, rgb: WHITE },
						{ text: a.flavor, rgb: mix(WHITE, ORANGE, 0.3), style: { italic: true } },
						{ text: "", rgb: WHITE },
						{ text: "Enter or Esc to continue", rgb: mix(WHITE, GOLD, 0.5), style: { dim: true } },
					];
					const trophy: Line[] = [...TROPHY.map((t) => ({ text: t, rgb: GOLD })), { text: "", rgb: WHITE }];
					const body = height - 2 >= trophy.length + words.length ? [...trophy, ...words] : words;
					const top = Math.max(0, Math.floor((height - 2 - body.length) / 2));
					const border = (l: string, r: string, y: number) => {
						let s = "";
						for (let x = 0; x < width; x++) {
							const ch = x === 0 ? l : x === width - 1 ? r : "═";
							s += paint(mix(GOLD, ORANGE, 0.5 + 0.5 * Math.sin((x + y - 2 * tick) / 6)), ch);
						}
						return s;
					};
					const lines = [border("╔", "╗", 0)];
					for (let y = 0; y < height - 2; y++) {
						const row = body[y - top];
						const cells: string[] = Array.from({ length: inner }, () => " ");
						const busy = new Set<number>();
						if (row && row.text) {
							const text = truncateToWidth(row.text, inner, "…");
							const w = visibleWidth(text);
							const left = Math.floor((inner - w) / 2);
							cells[left] = paint(row.rgb, text, row.style);
							for (let i = 1; i < w; i++) cells[left + i] = "";
							for (let i = left - 1; i <= left + w; i++) busy.add(i);
						}
						for (const p of particles) {
							const px = Math.floor(p.x * inner);
							if (Math.floor(p.y) === y + 1 && !busy.has(px) && cells[px] === " ") cells[px] = paint(p.rgb, p.glyph);
						}
						const side = paint(mix(GOLD, ORANGE, 0.5 + 0.5 * Math.sin((y - 2 * tick) / 6)), "║");
						lines.push(side + cells.join("") + side);
					}
					lines.push(border("╚", "╝", height));
					return lines;
				},
				handleInput(data: string) {
					if (matchesKey(data, "enter") || matchesKey(data, "escape")) {
						clearInterval(timer);
						done();
					}
				},
				invalidate() {},
				dispose: () => clearInterval(timer),
			};
		},
		{ overlay: true, overlayOptions: { anchor: "center", width: "70%", minWidth: 50, maxHeight: "80%" } },
	);
}
