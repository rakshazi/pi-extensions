import type { Achievement } from "../core/types.ts";
import { FORMAT } from "./style/format.ts";
import { PROMPTS } from "./style/prompts.ts";
import { VOICE } from "./style/voice.ts";

export const STYLE: Achievement[] = [
	{
		id: "polite", title: "Say Please", category: "style", rarity: "common", visibility: "hinted",
		rule: { fact: "prompt.polite", scope: "life", gte: 25 },
		description: "Send 25 prompts with a please or a thank you.",
		clue: "Manners cost nothing.",
		flavor: "Consent is attractive, and so are manners.",
	},
	{
		id: "all-caps", title: "Volume Knob Broken", category: "style", rarity: "common", visibility: "secret",
		rule: { fact: "prompt.caps", scope: "life", gte: 1 },
		description: "Send a prompt almost entirely in capitals.",
		clue: "Say it louder for the agents in the back.",
		flavor: "You yelled at the terminal. The terminal liked that.",
	},
	{
		id: "minimalist", title: "Minimalist Kink", category: "style", rarity: "common", visibility: "secret",
		rule: { fact: "prompt.short", scope: "life", gte: 25 },
		description: "Send 25 prompts of two words or fewer.",
		clue: "Brevity, weaponised.",
		flavor: "\"fix.\" is a complete sentence in your love language.",
	},
	{
		id: "essayist", title: "Prompt Essayist", category: "style", rarity: "rare", visibility: "hinted",
		rule: { fact: "prompt.essay", scope: "life", gte: 1 },
		description: "Send a single prompt of 1,000 words or more.",
		clue: "Why use ten words when a thousand will do?",
		flavor: "Longer than most READMEs. The context window felt that.",
	},
	{
		id: "just-one-thing", title: "Just One Small Thing", category: "style", rarity: "rare", visibility: "secret",
		rule: { fact: "just-one-thing", scope: "life", gte: 1 },
		description: "Open a session with \"just\" or \"quick\" and reach 40 turns.",
		clue: "It starts with one little word.",
		flavor: "It started with \"just\". Classic.",
	},
	{
		id: "send-pics", title: "Send Pics", category: "style", rarity: "rare", visibility: "hinted",
		rule: { fact: "prompt.image", scope: "life", gte: 10 },
		description: "Attach images to 10 prompts.",
		clue: "A thousand words, delivered as pixels.",
		flavor: "Words were never really your thing.",
	},
	{
		id: "twenty-questions", title: "Twenty Questions", category: "style", rarity: "common", visibility: "secret",
		rule: { fact: "prompt.question", scope: "life", gte: 100 },
		description: "End 100 prompts with a question mark.",
		clue: "Why? Why? Why?",
		flavor: "Some of them even had answers.",
	},
	{
		id: "dirty-talk", title: "Dirty Talk", category: "style", rarity: "common", visibility: "secret",
		rule: { fact: "prompt.swear", scope: "life", gte: 10 },
		description: "Swear in 10 prompts.",
		clue: "The agent has heard worse. Probably.",
		flavor: "Filthy language, and the agent did not even blush.",
	},
	...VOICE,
	...FORMAT,
	...PROMPTS,
];
