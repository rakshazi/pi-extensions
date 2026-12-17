import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { matchesKey, rgbColor, type KeyId, styleText, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { localDay } from "../core/facts.ts";
import type { Achievement, Category } from "../core/types.ts";
import { GOLD, RARITY_RGB, mix, tierOf, type RGB, type Style } from "./frames.ts";
import { newNav, navigate, type Action, type NavEvent } from "./nav.ts";
import { bar, headline, rowProgress, rowText, tally } from "./rows.ts";

export interface BrowserData {
	catalog: Achievement[];
	unlocked: ReadonlyMap<string, { at: number }>;
	progress: (a: Achievement) => { have: number; need: number } | undefined;
	roasts: boolean;
	onEvent: (what: NavEvent) => void;
}

const KEYS: [Action, KeyId[]][] = [
	["next", ["tab", "right"]], ["prev", ["shift+tab", "left"]], ["up", ["up"]], ["down", ["down"]],
	["pageUp", ["pageUp"]], ["pageDown", ["pageDown"]], ["home", ["home"]], ["end", ["end"]],
];

type Seg = [text: string, rgb: RGB, style?: Style];

const TABS: { label: string; category?: Category }[] = [
	{ label: "All" },
	{ label: "First Steps", category: "first-steps" },
	{ label: "Craft", category: "craft" },
	{ label: "Shipping", category: "shipping" },
	{ label: "Quality", category: "quality" },
	{ label: "Sessions", category: "sessions" },
	{ label: "Style", category: "style" },
	{ label: "Meta", category: "meta" },
	{ label: "Roasts", category: "roasts" },
];
const WHITE: RGB = [0xff, 0xff, 0xff];
const GREY: RGB = [0x9d, 0x9d, 0x9d];
// every row outside the list: two borders, header, bar, tabs, two rules, five detail rows, hint
const CHROME = 13;

export function showBrowser(ctx: ExtensionContext, data: BrowserData): Promise<void> {
	const tabs = TABS.filter((t) => data.roasts || t.category !== "roasts");
	const shown = data.roasts ? data.catalog : data.catalog.filter((a) => !a.roast);
	const count = tally(data.catalog, data.unlocked);

	return ctx.ui.custom<void>(
		(tui, theme, _kb, done) => {
			const mode = theme.getColorMode();
			const paint = (rgb: RGB, text: string, style?: Style) => styleText(text, { ...style, fg: rgbColor(...rgb) }, mode);
			const compose = (segs: Seg[], width: number) => {
				let out = "";
				let left = width;
				for (const [text, rgb, style] of segs) {
					if (left <= 0) break;
					const cut = visibleWidth(text) > left ? truncateToWidth(text, left, "…") : text;
					out += paint(rgb, cut, style);
					left -= visibleWidth(cut);
				}
				return out + " ".repeat(Math.max(0, left));
			};
			const nav = newNav();
			let span = 3;
			const list = () => {
				const c = tabs[nav.tab].category;
				return c ? shown.filter((a) => a.category === c) : shown;
			};

			const row = (a: Achievement, cursor: boolean): Seg[] => {
				const pointer: Seg = [cursor ? "▸ " : "  ", GOLD, { bold: true }];
				const got = data.unlocked.get(a.id);
				if (got) {
					const rgb = RARITY_RGB[tierOf(a)];
					return [pointer, [`◆ ${rowText(a, true).title}`, rgb, { bold: true }], [`  ${tierOf(a).toUpperCase()}`, rgb], [`  ${localDay(new Date(got.at))}`, GREY]];
				}
				const text = rowText(a, false);
				const p = rowProgress(a, false, data.progress);
				const segs: Seg[] = [pointer, [`◇ ${text.title}`, GREY, { dim: true }]];
				if (p) segs.push([`  [${p.have}/${p.need}]`, GREY]);
				segs.push([`  ${text.body}`, GREY, { dim: true, italic: a.visibility !== "visible" }]);
				return segs;
			};

			// two wrapped rows per field: the longest flavor is 101 characters
			const wrap = ([text, rgb, style]: Seg, width: number): Seg[][] => {
				const rows: Seg[][] = wrapTextWithAnsi(text, width)
					.slice(0, 2)
					.map((t) => [[t, rgb, style]]);
				while (rows.length < 2) rows.push([]);
				return rows;
			};

			const detail = (a: Achievement, width: number): Seg[][] => {
				const got = data.unlocked.has(a.id);
				const text = rowText(a, got);
				const rgb = got ? RARITY_RGB[tierOf(a)] : GREY;
				const head: Seg[] = [[text.title, rgb, { bold: true }]];
				if (got) head.push([`  ${tierOf(a).toUpperCase()}`, rgb]);
				const p = rowProgress(a, got, data.progress);
				const last: Seg = got
					? [a.flavor, mix(WHITE, rgb, 0.3), { italic: true }]
					: p
						? [`${bar(p.have, p.need, 20)} ${p.have}/${p.need}`, GOLD]
						: ["", GREY];
				return [head, ...wrap([text.body, WHITE], width), ...wrap(last, width)];
			};

			return {
				render(width: number): string[] {
					const inner = width - 4;
					const height = Math.floor(tui.terminal.rows * 0.85);
					span = Math.max(3, height - CHROME);
					const items = list();
					if (nav.sel < nav.top) nav.top = nav.sel;
					if (nav.sel >= nav.top + span) nav.top = nav.sel - span + 1;
					const edge = paint(GOLD, "│");
					const line = (segs: Seg[]) => `${edge} ${compose(segs, inner)} ${edge}`;
					const rule = paint(GOLD, `├${"─".repeat(width - 2)}┤`);

					const tabSegs: Seg[][] = tabs.map((t, i): Seg[] =>
						i === nav.tab ? [[`[${t.label}]`, GOLD, { bold: true }], [" ", GREY]] : [[` ${t.label} `, GREY], [" ", GREY]],
					);
					// on a narrow overlay the strip starts late enough to keep the active tab on screen
					const stripWidth = (from: number) => tabSegs.slice(from, nav.tab + 1).flat().reduce((w, [t]) => w + visibleWidth(t), 0);
					let first = 0;
					while (first < nav.tab && stripWidth(first) > inner) first++;
					const barWidth = Math.max(0, Math.min(40, inner - 6));
					const pct = Math.floor((100 * count.core) / count.coreTotal);
					const lines = [
						paint(GOLD, `╭${"─".repeat(width - 2)}╮`),
						line([[headline(count, data.roasts), GOLD, { bold: true }]]),
						line([[`${bar(count.core, count.coreTotal, barWidth)} ${pct}%`, GOLD]]),
						line(tabSegs.slice(first).flat()),
						rule,
					];
					for (let i = 0; i < span; i++) {
						const a = items[nav.top + i];
						lines.push(line(a ? row(a, nav.top + i === nav.sel) : []));
					}
					lines.push(rule);
					for (const segs of detail(items[nav.sel], inner)) lines.push(line(segs));
					lines.push(line([["←/→ or Tab switch tabs · ↑/↓ PgUp/PgDn Home/End move · Esc or q close", GREY, { dim: true }]]));
					lines.push(paint(GOLD, `╰${"─".repeat(width - 2)}╯`));
					return lines;
				},
				handleInput(key: string) {
					if (matchesKey(key, "escape") || matchesKey(key, "q")) return done();
					const act = KEYS.find(([, names]) => names.some((k) => matchesKey(key, k)))?.[0];
					if (!act) return;
					for (const e of navigate(nav, act, tabs.length, list().length, span)) data.onEvent(e);
					tui.requestRender();
				},
				invalidate() {},
			};
		},
		{ overlay: true, overlayOptions: { anchor: "center", width: "80%", maxHeight: "85%" } },
	);
}
