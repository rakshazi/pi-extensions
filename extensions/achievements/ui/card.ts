import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Text, rgbColor, styleText } from "@earendil-works/pi-tui";
import type { Achievement, Rarity } from "../core/types.ts";
import { RARITY_RGB, tierOf } from "./frames.ts";

export const CARD = "achievement";

/** Cards written now carry their own copy, so they still render before the catalog loads. */
export interface CardData {
	id: string;
	title?: string;
	description?: string;
	flavor?: string;
	rarity?: Rarity;
	roast?: boolean;
}

type CardActor = { title: string; description: string; flavor: string; rarity: Rarity; roast?: boolean };

function cardActor(data: CardData, byId: () => Map<string, Achievement> | undefined): CardActor | undefined {
	const known = byId()?.get(data.id);
	if (known) return known;
	if (!data.title || !data.description || !data.flavor || (!data.rarity && data.roast !== true)) return undefined;
	return { title: data.title, description: data.description, flavor: data.flavor, rarity: data.rarity ?? "common", roast: data.roast };
}

export function registerCard(pi: ExtensionAPI, byId: () => Map<string, Achievement> | undefined): void {
	pi.registerEntryRenderer<CardData>(CARD, (entry, { expanded }, theme) => {
		const a = entry.data ? cardActor(entry.data, byId) : undefined;
		if (!a) return undefined;
		const mode = theme.getColorMode();
		const [r, g, b] = RARITY_RGB[tierOf(a as Achievement)];
		const fg = rgbColor(r, g, b);
		const head = `✦ ${a.roast ? "Roasted" : "Achievement unlocked"} · ${a.title} · ${a.description}`;
		const lines = [styleText(head, { fg, bold: true }, mode)];
		if (expanded) lines.push(styleText(`  ${a.flavor}`, { fg, italic: true, dim: true }, mode));
		return new Text(lines.join("\n"), 0, 0);
	});
}
