import type { Achievement } from "../core/types.ts";
import { LIVING } from "./first-steps/living.ts";
import { TERMINAL } from "./first-steps/terminal.ts";
import { WORKSHOP } from "./first-steps/workshop.ts";

export const FIRST_STEPS: Achievement[] = [
	{
		id: "first-prompt", title: "Hello, World", category: "first-steps", rarity: "common", visibility: "visible",
		rule: { fact: "prompt", scope: "life", gte: 1 },
		description: "Send your first prompt.",
		flavor: "Every disaster starts with a single message.",
	},
	{
		id: "first-edit", title: "Hands On", category: "first-steps", rarity: "common", visibility: "visible",
		rule: { fact: "edit.ok", scope: "life", gte: 1 },
		description: "Land your first successful edit.",
		flavor: "One file touched. The repo felt that.",
	},
	{
		id: "first-shell", title: "Bash Me Up", category: "first-steps", rarity: "common", visibility: "secret",
		rule: { fact: "bash.ok", scope: "life", gte: 1 },
		description: "Run a shell command that exits clean.",
		clue: "The little black window has needs too.",
		flavor: "The shell accepted you, which is bold of both of you.",
	},
	{
		id: "first-test", title: "Test Subject", category: "first-steps", rarity: "common", visibility: "visible",
		rule: { fact: "test.pass", scope: "life", gte: 1 },
		description: "Watch a test run pass.",
		flavor: "Tests, run voluntarily. A rare kink.",
	},
	{
		id: "first-web", title: "Touch Grass, Digitally", category: "first-steps", rarity: "common", visibility: "hinted",
		rule: { fact: "web.ok", scope: "life", gte: 1 },
		description: "Search or fetch something from the web.",
		clue: "The world outside the repo has a search bar.",
		flavor: "You left the codebase and the internet was right there, wearing something questionable.",
	},
	{
		id: "first-delegate", title: "Somebody Else's Problem", category: "first-steps", rarity: "rare", visibility: "hinted",
		rule: { fact: "delegate.ok", scope: "life", gte: 1 },
		description: "Hand a task to a subagent.",
		clue: "Why do it yourself?",
		flavor: "A clone will do it worse, in parallel, and you will thank it.",
	},
	{
		id: "first-ask", title: "Asked For Directions", category: "first-steps", rarity: "common", visibility: "hinted",
		rule: { fact: "ask.ok", scope: "life", gte: 1 },
		description: "Let the agent ask you a clarifying question.",
		clue: "Even legends ask for directions.",
		flavor: "It asked before guessing. Growth, from one of you.",
	},
	{
		id: "first-memory", title: "Dear Diary", category: "first-steps", rarity: "common", visibility: "secret",
		rule: { fact: "memory.write", scope: "life", gte: 1 },
		description: "Have the agent save something to memory.",
		clue: "Some things are worth writing down.",
		flavor: "It will remember this, so choose your next words carefully.",
	},
	...TERMINAL,
	...WORKSHOP,
	...LIVING,
];
