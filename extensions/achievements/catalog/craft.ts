import type { Achievement } from "../core/types.ts";
import { FILES } from "./craft/files.ts";
import { REACH } from "./craft/reach.ts";
import { SHELL } from "./craft/shell.ts";

export const CRAFT: Achievement[] = [
	{
		id: "read-100", title: "Well Read", category: "craft", rarity: "common", visibility: "visible",
		rule: { fact: "read.ok", scope: "life", gte: 100 },
		description: "Read 100 files.",
		flavor: "Reconnaissance is a form of foreplay, and you have done a lot of it.",
	},
	{
		id: "read-1000", title: "Speed Reader", category: "craft", rarity: "rare", visibility: "visible",
		rule: { fact: "read.ok", scope: "life", gte: 1000 },
		description: "Read 1,000 files.",
		flavor: "A thousand files read, retention unverified, confidence entirely unaffected.",
	},
	{
		id: "edit-100", title: "Touch Typist of Chaos", category: "craft", rarity: "common", visibility: "visible",
		rule: { fact: "edit.ok", scope: "life", gte: 100 },
		description: "Make 100 edits.",
		flavor: "The diff now knows your habits better than your therapist does.",
	},
	{
		id: "edit-1000", title: "Death by a Thousand Cuts", category: "craft", rarity: "rare", visibility: "visible",
		rule: { fact: "edit.ok", scope: "life", gte: 1000 },
		description: "Make 1,000 edits.",
		flavor: "A thousand small cuts. The codebase is still standing, mostly.",
	},
	{
		id: "edit-10000", title: "Ship of Theseus", category: "craft", rarity: "epic", visibility: "visible",
		rule: { fact: "edit.ok", scope: "life", gte: 10000 },
		description: "Make 10,000 edits.",
		flavor: "Is it still the same codebase? Theseus would like a word.",
	},
	{
		id: "bash-100", title: "Shell-Shocked", category: "craft", rarity: "common", visibility: "visible",
		rule: { fact: "bash.ok", scope: "life", gte: 100 },
		description: "Run 100 shell commands.",
		flavor: "The terminal stopped flinching around you.",
	},
	{
		id: "tool-ext-25", title: "Third-Party Hands", category: "craft", rarity: "rare", visibility: "visible",
		rule: { fact: "tool.ext", scope: "life", gte: 25 },
		description: "Use tools from extensions 25 times.",
		flavor: "The agent picked up some tools on its travels and uses them with confidence.",
	},
	{
		id: "100500", title: "100500", category: "craft", rarity: "legendary", visibility: "visible",
		rule: { fact: "tool", scope: "life", gte: 100500 },
		description: "Make 100,500 tool calls.",
		flavor: "Стопятьсот, officially. The internet's favourite made-up number is now your real tool count. +100500.",
	},
	{
		id: "search-50", title: "Grep Gremlin", category: "craft", rarity: "common", visibility: "visible",
		rule: { fact: "search.ok", scope: "life", gte: 50 },
		description: "Run 50 searches.",
		flavor: "Most of them were for things that were already open in another tab.",
	},
	{
		id: "tool-polycule", title: "Toolbox Polycule", category: "craft", rarity: "rare", visibility: "hinted",
		rule: { fact: "tool.new", scope: "session", gte: 8 },
		description: "Use 8 different tools in one session.",
		clue: "Variety, all in one sitting.",
		flavor: "Eight tools in one session. An open relationship with your toolchain.",
	},
	{
		id: "long-haul", title: "Worth the Wait", category: "craft", rarity: "rare", visibility: "secret",
		rule: { fact: "tool.long", scope: "life", gte: 1 },
		description: "Sit through a single tool call of five minutes or more.",
		clue: "Some things should not be rushed.",
		flavor: "It did finish, eventually, after five minutes of pure anticipation.",
	},
	{
		id: "group-activity", title: "Group Activity", category: "craft", rarity: "rare", visibility: "secret",
		rule: { fact: "turn.wide", scope: "life", gte: 1 },
		description: "Fire five or more tool calls in a single turn.",
		clue: "Why wait your turn?",
		flavor: "Five at once. Everybody got a turn.",
	},
	...SHELL,
	...FILES,
	...REACH,
];
