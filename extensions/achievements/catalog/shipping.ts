import type { Achievement } from "../core/types.ts";
import { COMMITS } from "./shipping/commits.ts";
import { GIT } from "./shipping/git.ts";
import { OPS } from "./shipping/ops.ts";

export const SHIPPING: Achievement[] = [
	{
		id: "first-commit", title: "Committed at Last", category: "shipping", rarity: "common", visibility: "visible",
		rule: { fact: "commit.ok", scope: "life", gte: 1 },
		description: "Make a git commit from a session.",
		flavor: "You finally made it official.",
	},
	{
		id: "commit-100", title: "Serial Committer", category: "shipping", rarity: "rare", visibility: "visible",
		rule: { fact: "commit.ok", scope: "life", gte: 100 },
		description: "Make 100 commits.",
		flavor: "Commitment was never the issue, and the log can prove it.",
	},
	{
		id: "first-push", title: "Out the Door", category: "shipping", rarity: "common", visibility: "visible",
		rule: { fact: "push.ok", scope: "life", gte: 1 },
		description: "Push to a remote.",
		flavor: "Pushed. The remote had no idea what was coming.",
	},
	{
		id: "first-pr", title: "PRincess", category: "shipping", rarity: "rare", visibility: "hinted",
		rule: { fact: "pr.ok", scope: "life", gte: 1 },
		description: "Open a pull request from a session.",
		clue: "Put on a crown and ask to be merged.",
		flavor: "All dressed up for a merge.",
	},
	{
		id: "friday-push", title: "Read-Only Friday", category: "shipping", rarity: "epic", visibility: "secret",
		rule: { fact: "push.friday", scope: "life", gte: 1 },
		description: "Push on a Friday after 16:00.",
		clue: "There is one day you are told never to do this.",
		flavor: "Pushed on a Friday afternoon. See you Monday. Or Saturday.",
	},
	{
		id: "midnight-push", title: "3 A.M. Deploy", category: "shipping", rarity: "legendary", visibility: "secret",
		rule: { fact: "push.night", scope: "life", gte: 1 },
		description: "Push between midnight and 05:00.",
		clue: "Nothing good ships after midnight.",
		flavor: "Shipped in the small hours. The moon saw everything.",
	},
	...COMMITS,
	...GIT,
	...OPS,
];
