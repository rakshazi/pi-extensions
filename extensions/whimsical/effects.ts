import { stripAnsi } from "./ansi.ts";

export { stripAnsi };

export type RGB = readonly [number, number, number];

export const PALETTE: readonly RGB[] = [
	[255, 105, 180], // pink
	[255, 196, 87], // gold
	[126, 255, 179], // mint
	[86, 204, 242], // cyan
	[179, 136, 255], // lavender
];

const PINK = PALETTE[0];
const GOLD = PALETTE[1];
const MINT = PALETTE[2];
const CYAN = PALETTE[3];
const LAVENDER = PALETTE[4];
const TEAL: RGB = [40, 90, 110];
const SLATE: RGB = [60, 70, 90];

const KAOMOJI = [
	"(＾ω＾)",
	"(๑•̀ㅂ•́)و✧",
	"ヽ(°〇°)ﾉ",
	"(⌐■_■)",
	"(ﾉ◕ヮ◕)ﾉ*:･ﾟ✧",
	"(¬‿¬)",
	"(・∀・)",
	"＼(^o^)／",
	"(￣▽￣)ノ",
	"(ง'̀-'́)ง",
];

const SFX = ["ドキドキ", "バイン", "ドカーン", "ピキピキ", "ワクワク", "バチバチ", "ゴゴゴ", "シュッ"];

const SPINNER_FRAMES = ["✦", "✧", "⚡", "✷", "✶", "✵", "✴", "✳"];

export function paint(text: string, color: RGB): string {
	const [r, g, b] = color;
	return `\x1b[38;2;${r};${g};${b}m${text}\x1b[0m`;
}

export function dim(text: string): string {
	return `\x1b[2m${text}\x1b[0m`;
}

export function rainbow(text: string, tick: number): string {
	return [...text]
		.map((character, index) => paint(character, PALETTE[(index + tick) % PALETTE.length]))
		.join("");
}

export function beamBar(tick: number, width = 18): string {
	const head = (tick % (width + 8)) - 4;
	let bar = "";
	for (let i = 0; i < width; i++) {
		if (i === head) bar += paint("█", CYAN);
		else if (i === head - 1) bar += paint("▓", MINT);
		else if (i === head - 2) bar += paint("▒", GOLD);
		else bar += paint("━", TEAL);
	}
	return bar;
}

export function manaBar(tick: number): string {
	const filled = 3 + (tick % 6);
	return paint("█", MINT).repeat(filled) + paint("░", SLATE).repeat(8 - filled);
}

export function kaomoji(tick: number): string {
	return KAOMOJI[Math.floor(tick / 8) % KAOMOJI.length];
}

export function sfx(tick: number): string {
	return SFX[Math.floor(tick / 6) % SFX.length];
}

export function spinnerFrame(tick: number): string {
	return paint(SPINNER_FRAMES[tick % SPINNER_FRAMES.length], PALETTE[tick % PALETTE.length]);
}

export interface RunStats {
	turns: number;
	casts: number;
}

export function beamWidget(tick: number, stats: RunStats): string[] {
	const line1 = `${paint("⚡", GOLD)} ${paint("JAPANEESINGU", PINK)} ${paint("BIIMU", LAVENDER)} ${beamBar(tick)} ${paint("⚡", GOLD)}`;
	const line2 = `${kaomoji(tick)}  ${dim(`turn ${stats.turns}`)} ${dim("·")} ${dim(`${stats.casts} ${stats.casts === 1 ? "spell" : "spells"} cast`)} ${dim("·")} ${paint(sfx(tick), CYAN)} ${manaBar(tick)}`;
	return [line1, line2];
}

export function burstWidget(tick: number, stats: RunStats, aborted: boolean): string[] {
	const line1 = `${paint("💥", GOLD)} ${rainbow("BOOOM!", tick)} ${paint("WHOOSH! GOOO!", GOLD)} ${paint("💥", GOLD)}`;
	const line2 = `${kaomoji(tick)}  ${stats.turns} ${stats.turns === 1 ? "turn" : "turns"} · ${stats.casts} ${stats.casts === 1 ? "spell" : "spells"} cast · ${aborted ? "the beam fizzled..." : "isekai complete!"}`;
	return [line1, line2];
}

export function previewWidget(samples: readonly string[], tick: number): string[] {
	const header = `${paint("⚡", GOLD)} ${paint("WHIMSICAL PREVIEW", LAVENDER)} ${paint("⚡", GOLD)}`;
	return [header, ...samples.map((sample, index) => `${paint("▶", CYAN)} ${rainbow(sample, tick + index)}`)];
}
