import type { Achievement } from "../core/types.ts";

export type RGB = readonly [number, number, number];
export interface Style {
	bold?: boolean;
	italic?: boolean;
	dim?: boolean;
}
export type Paint = (rgb: RGB | undefined, text: string, style?: Style) => string;

export const RARITY_RGB = {
	common: [0x1e, 0xff, 0x00],
	rare: [0x00, 0x70, 0xdd],
	epic: [0xa3, 0x35, 0xee],
	legendary: [0xff, 0x80, 0x00],
	roast: [0xff, 0x4f, 0x9a],
} as const satisfies Record<string, RGB>;
export const GOLD: RGB = [0xff, 0xd1, 0x00];
const WHITE: RGB = [0xff, 0xff, 0xff];

export const TICK_MS = 80;
export const HOLD_MS = { common: 5000, rare: 7000, epic: 9000, legendary: 9000, roast: 6000 } as const;
const SWEEP_TICKS = 10; // the common and roast highlight crosses the header once in 800 ms
const SPARKLES = 6;
const SPARKLE_GLYPHS = ["✦", "✧", "⋆", "·"];

export type Tier = keyof typeof RARITY_RGB;
export const tierOf = (a: Achievement): Tier => (a.roast ? "roast" : a.rarity);

export function mix(a: RGB, b: RGB, t: number): RGB {
	const at = (i: 0 | 1 | 2) => Math.round(a[i] + (b[i] - a[i]) * t);
	return [at(0), at(1), at(2)];
}

interface Cell {
	text: string;
	w: number;
	rgb?: RGB;
	style?: Style;
	border?: boolean;
}

export interface FrameInput {
	a: Achievement;
	width: number;
	tick: number;
	paint: Paint;
	vw: (s: string) => number;
	cut: (s: string, width: number) => string;
}

export function bandFrame({ a, width, tick, paint, vw, cut }: FrameInput): string[] {
	const tier = tierOf(a);
	if (width < 8) return Array.from({ length: tier === "common" ? 3 : 4 }, () => " ".repeat(Math.max(0, width)));
	const base: RGB = RARITY_RGB[tier];
	const inner = width - 2;
	const cell = (text: string, rgb?: RGB, style?: Style, border = false): Cell => ({ text, w: vw(text), rgb, style, border });
	const dashes = (n: number) => Array.from({ length: Math.max(0, n) }, () => cell("─", base, undefined, true));
	const side = (ch: string) => cell(ch, base, undefined, true);

	const headerText = tier === "roast" ? "✦ ROASTED ✦" : "✦ ACHIEVEMENT UNLOCKED ✦";
	const label = tier === "roast" ? "ROAST" : a.rarity.toUpperCase();
	const head = cut(headerText, Math.max(1, width - 6));
	const labelGap = width - 8 - vw(head) - vw(label);
	const header: Cell[] = [side("╭"), ...dashes(1), cell(" "), cell(head, GOLD, { bold: true }), cell(" ")];
	if (labelGap >= 1) header.push(...dashes(labelGap), cell(" "), cell(label, base, { bold: true }), cell(" "), ...dashes(1));
	else header.push(...dashes(width - 5 - vw(head)));
	header.push(side("╮"));

	const content = (cells: Cell[]): Cell[] => {
		const used = cells.reduce((n, c) => n + c.w, 0);
		return [side("│"), ...cells, ...Array.from({ length: Math.max(0, inner - used) }, () => cell(" ")), side("│")];
	};
	const room = inner - 4;
	const title = cut(a.title, room);
	const titleCells = [cell("  "), cell(title, base, { bold: true })];
	const descRoom = room - vw(title) - 3;
	if (width >= 60 && descRoom >= 8) titleCells.push(cell("   "), cell(cut(a.description, descRoom)));
	const rows: Cell[][] = [header, content(titleCells)];
	if (tier !== "common") rows.push(content([cell("  "), cell(cut(a.flavor, room), undefined, { italic: true, dim: true })]));
	rows.push([side("╰"), ...dashes(inner), side("╯")]);

	const moving = tier === "rare" || tier === "epic" || tier === "legendary";
	const sweepAt = Math.round((tick / SWEEP_TICKS) * (width + 6)) - 6;
	for (const [r, row] of rows.entries()) {
		let x = 0;
		for (const c of row) {
			if (c.border) {
				if (moving) c.rgb = mix(base, WHITE, 0.25 + 0.25 * Math.sin((x - 2 * tick) / 8));
				else if (r === 0 && tick < SWEEP_TICKS && x >= sweepAt && x < sweepAt + 6) c.rgb = mix(base, WHITE, 0.7);
			}
			x += c.w;
		}
	}

	if (tier === "epic" || tier === "legendary") {
		const blanks: Cell[] = [];
		for (const row of rows.slice(1, 3)) for (const c of row.slice(1, -1)) if (c.text === " ") blanks.push(c);
		const glow = tier === "legendary" ? GOLD : mix(base, WHITE, 0.5);
		for (let i = 0; i < SPARKLES && blanks.length > 0; i++) {
			const h = Math.imul((tick >> 2) + 1, 73856093) ^ Math.imul(i + 1, 19349663);
			const c = blanks[(h >>> 0) % blanks.length];
			c.text = SPARKLE_GLYPHS[((h >>> 8) & 0xff) % SPARKLE_GLYPHS.length];
			c.rgb = glow;
		}
	}

	return rows.map((row) => row.map((c) => (c.text.trim() === "" && !c.border ? c.text : paint(c.rgb, c.text, c.style))).join(""));
}
