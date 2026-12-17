import type { Achievement } from "../core/types.ts";
import { CODE_SINS } from "./roasts/code.ts";
import { SHELL_SINS } from "./roasts/shell.ts";

export const ROASTS: Achievement[] = [
	{
		id: "roast.no-tests", title: "Vibes-Based Engineering", category: "roasts", rarity: "common", visibility: "secret", roast: true,
		rule: { fact: "roast.no-tests", scope: "life", gte: 1 },
		description: "Spend 30 turns with 3 or more edits and no test run.",
		clue: "Tests are a lifestyle choice, apparently.",
		flavor: "Changes everywhere, tests nowhere, and it works because you said so.",
	},
	{
		id: "roast.edit-loop", title: "One More Small Change", category: "roasts", rarity: "common", visibility: "secret", roast: true,
		rule: { fact: "roast.edit-loop", scope: "life", gte: 1 },
		description: "Edit the same file 50 times in one session.",
		clue: "The file is starting to recognise you.",
		flavor: "The file has asked for a restraining order. You edited it anyway.",
	},
	{
		id: "roast.no-commit", title: "Fear of Commitment", category: "roasts", rarity: "common", visibility: "secret", roast: true,
		rule: { fact: "roast.no-commit", scope: "life", gte: 1 },
		description: "Fifty edits in a session and zero commits.",
		clue: "So much touching.",
		flavor: "All those edits and no commit. Even your hands want a relationship with consequences.",
	},
	{
		id: "roast.command-loop", title: "Again? Again.", category: "roasts", rarity: "common", visibility: "secret", roast: true,
		rule: { fact: "roast.command-loop", scope: "life", gte: 1 },
		description: "Fail the exact same command five times in a row.",
		clue: "Maybe this time it will do a different thing.",
		flavor: "Insanity is the same command five times. You did it with feeling.",
	},
	{
		id: "roast.no-read", title: "README? Never Heard of Her", category: "roasts", rarity: "common", visibility: "secret", roast: true,
		rule: { fact: "roast.no-read", scope: "life", gte: 1 },
		description: "Make five edits before reading a single file.",
		clue: "Why read when you can guess?",
		flavor: "Five edits, zero reads. Bold to skip the foreplay.",
	},
	{
		id: "roast.error-wall", title: "Red Text Connoisseur", category: "roasts", rarity: "common", visibility: "secret", roast: true,
		rule: { fact: "roast.error-wall", scope: "life", gte: 1 },
		description: "Ten tool errors in a row.",
		clue: "A fine vintage of stack traces.",
		flavor: "A wall of red, and you kept walking into it. Tasting notes: regret, oak, stack trace.",
	},
	{
		id: "roast.caps", title: "Caps Lock Diplomacy", category: "roasts", rarity: "common", visibility: "secret", roast: true,
		rule: { fact: "roast.caps", scope: "life", gte: 1 },
		description: "Shout in capitals three times in one session.",
		clue: "Negotiations have broken down.",
		flavor: "The agent heard every capital letter. It is not your hostage negotiator.",
	},
	{
		id: "roast.abort", title: "Ctrl+C Couture", category: "roasts", rarity: "common", visibility: "hinted", roast: true,
		rule: { fact: "abort", scope: "life", gte: 25 },
		description: "Interrupt the agent 25 times.",
		clue: "Know your safe word.",
		flavor: "You pulled out twenty-five times. The agent has trust issues now.",
	},
	{
		id: "roast.essay-loop", title: "Explain It Again, Slower", category: "roasts", rarity: "common", visibility: "secret", roast: true,
		rule: { fact: "prompt.question", scope: "session", gte: 20 },
		description: "Ask 20 questions in one session.",
		clue: "Curiosity, or an interrogation.",
		flavor: "Twenty questions in one sitting. The agent wants a lawyer.",
	},
	...SHELL_SINS,
	...CODE_SINS,
];
