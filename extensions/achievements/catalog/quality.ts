import type { Achievement } from "../core/types.ts";
import { CHECKS } from "./quality/checks.ts";
import { OUTPUT } from "./quality/output.ts";
import { TESTS } from "./quality/tests.ts";

export const QUALITY: Achievement[] = [
	{
		id: "failure-foreplay", title: "Failure Foreplay", category: "quality", rarity: "rare", visibility: "hinted",
		rule: { fact: "test.recovered", scope: "life", gte: 1 },
		description: "Turn a failing test run into a passing one in the same session.",
		clue: "A little red before the green.",
		flavor: "Red, then green. The build-up was appreciated.",
	},
	{
		id: "bug-squasher", title: "Bug Squasher", category: "quality", rarity: "rare", visibility: "visible",
		rule: { fact: "test.recovered", scope: "life", gte: 25 },
		description: "Recover 25 failing test runs.",
		flavor: "That is a lot of tiny legs on the bottom of your shoe.",
	},
	{
		id: "exterminator", title: "Exterminator", category: "quality", rarity: "epic", visibility: "visible",
		rule: { fact: "test.recovered", scope: "life", gte: 250 },
		description: "Recover 250 failing test runs.",
		flavor: "The bugs tell their young about you.",
	},
	{
		id: "evergreen", title: "Evergreen", category: "quality", rarity: "rare", visibility: "visible",
		rule: { fact: "test.pass", scope: "life", gte: 500 },
		description: "See 500 passing test runs.",
		flavor: "The suite has been green so long it might just be paint.",
	},
	{
		id: "lint-licker", title: "Lint Licker", category: "quality", rarity: "common", visibility: "hinted",
		rule: { fact: "lint.pass", scope: "life", gte: 25 },
		description: "Pass 25 lint or typecheck runs.",
		clue: "It tastes like clean diffs.",
		flavor: "Mild aftertaste of semicolons.",
	},
	{
		id: "build-whisperer", title: "Build Whisperer", category: "quality", rarity: "rare", visibility: "secret",
		rule: { fact: "build.whisper", scope: "life", gte: 1 },
		description: "Fail a build three times, then pass it, in one session.",
		clue: "Three nos, then a yes.",
		flavor: "Persistence or a kink. Either way, bravo.",
	},
	{
		id: "red-green", title: "Red, Green, Smug", category: "quality", rarity: "epic", visibility: "hinted",
		rule: { fact: "red-green", scope: "life", gte: 1 },
		description: "Watch a test fail before the first edit, then pass after the fix.",
		clue: "The test came first. Scandalous.",
		flavor: "Proper TDD, spotted in the wild, and nobody brought a camera.",
	},
	{
		id: "first-try", title: "Suspiciously Green", category: "quality", rarity: "rare", visibility: "secret",
		rule: { fact: "first-try", scope: "life", gte: 1 },
		description: "Make ten or more edits, then pass the session's first test run.",
		clue: "It worked the first time. Check again.",
		flavor: "All green on the first run. Check that the tests run at all.",
	},
	{
		id: "flawless", title: "Flawless Victory", category: "quality", rarity: "epic", visibility: "hinted",
		rule: { fact: "streak.200", scope: "life", gte: 1 },
		description: "Two hundred tool calls in a row without an error, in one session.",
		clue: "Two hundred moves, zero mistakes.",
		flavor: "Two hundred calls, and the error counter never twitched.",
	},
	{
		id: "flawless-1000", title: "Untouchable", category: "quality", rarity: "legendary", visibility: "visible",
		rule: { fact: "streak.1000", scope: "life", gte: 1 },
		description: "A thousand tool calls in a row without an error, in one session.",
		flavor: "Frame it and hang it next to the diploma.",
	},
	...TESTS,
	...CHECKS,
	...OUTPUT,
];
