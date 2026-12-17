import type { Achievement } from "../core/types.ts";
import { CATEGORIES } from "./meta/categories.ts";
import { COUNTS } from "./meta/counts.ts";
import { TIME } from "./meta/time.ts";

export const META: Achievement[] = [
	{
		id: "collector-10", title: "Collector of Small Victories", category: "meta", rarity: "common", visibility: "visible",
		rule: { meta: "count", of: "core", gte: 10 },
		description: "Unlock 10 achievements.",
		flavor: "Small wins, stacked up, shelf space required.",
	},
	{
		id: "collector-30", title: "Size Matters", category: "meta", rarity: "rare", visibility: "visible",
		rule: { meta: "count", of: "core", gte: 30 },
		description: "Unlock 30 achievements.",
		flavor: "You have started naming the trophies.",
	},
	{
		id: "secret-menu", title: "Secret Menu", category: "meta", rarity: "epic", visibility: "hinted",
		rule: { meta: "count", of: "secret", gte: 10 },
		description: "Unlock 10 secret achievements.",
		clue: "There is a drawer behind the counter.",
		flavor: "You found the drawer, and it was full.",
	},
	{
		id: "whole-set", title: "The Whole Set", category: "meta", rarity: "legendary", visibility: "visible",
		rule: { meta: "all" },
		description: "Unlock every other achievement.",
		flavor: "All of them. Go outside.",
	},
	...COUNTS,
	...CATEGORIES,
	...TIME,
];
