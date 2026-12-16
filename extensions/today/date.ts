export const ENTRY = "today";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

type Entry = { type?: unknown; customType?: unknown; data?: unknown };
export type Mark = { date: string; anchor?: true };
export type Plan = { anchor: string; write?: Mark; note?: string };

/** The local calendar date as the model reads it, e.g. "2026-03-09, Monday". */
export function stamp(now: Date): string {
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}, ${DAYS[now.getDay()]}`;
}

/** Reads the branch: which date the system prompt carries, and whether a new one gets announced. */
export function plan(branch: Entry[], today: string, runStart: boolean): Plan {
	let anchor: string | undefined;
	let announced: string | undefined;
	let compacted = false;
	for (const entry of branch) {
		if (entry.type === "compaction") compacted = true;
		if (entry.type !== "custom" || entry.customType !== ENTRY) continue;
		const mark = entry.data as Mark;
		announced = mark.date;
		if (mark.anchor) {
			anchor = mark.date;
			compacted = false;
		}
	}
	// the anchor moves only at a run start after a compaction, where the cached prefix is gone anyway
	if (runStart && (anchor === undefined || (compacted && anchor !== today))) {
		return { anchor: today, write: { date: today, anchor: true } };
	}
	if (announced === today) return { anchor: anchor ?? today };
	const note = `<date-change>\nThe date changed: today is ${today}.\n</date-change>`;
	return { anchor: anchor ?? today, write: { date: today }, note };
}
