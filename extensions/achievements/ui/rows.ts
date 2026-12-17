import type { Achievement } from "../core/types.ts";

// The only place that decides what a row may reveal; a locked secret shows its clue and nothing else.
export function rowText(a: Achievement, unlocked: boolean): { title: string; body: string } {
	if (unlocked || a.visibility === "visible") return { title: a.title, body: a.description };
	if (a.visibility === "hinted") return { title: a.title, body: a.clue ?? "" };
	return { title: "???", body: a.clue ?? "" };
}

type Progress = { have: number; need: number } | undefined;

// a secret's counter would give away what it counts by watching it climb
export function rowProgress(a: Achievement, unlocked: boolean, progress: (a: Achievement) => Progress): Progress {
	return unlocked || a.visibility === "secret" ? undefined : progress(a);
}

export interface Tally {
	core: number;
	coreTotal: number;
	roasts: number;
	roastTotal: number;
}

export function tally(catalog: Achievement[], unlocked: ReadonlyMap<string, unknown>): Tally {
	const t = { core: 0, coreTotal: 0, roasts: 0, roastTotal: 0 };
	for (const a of catalog) {
		const got = unlocked.has(a.id) ? 1 : 0;
		if (a.roast) {
			t.roastTotal++;
			t.roasts += got;
		} else {
			t.coreTotal++;
			t.core += got;
		}
	}
	return t;
}

export function headline(t: Tally, roasts: boolean): string {
	const core = `Achievements ${t.core}/${t.coreTotal}`;
	return roasts ? `${core} · Roasts ${t.roasts}/${t.roastTotal}` : core;
}

export function bar(have: number, need: number, width: number): string {
	const full = need > 0 ? Math.round((Math.min(have, need) / need) * width) : width;
	return "█".repeat(full) + "░".repeat(width - full);
}
