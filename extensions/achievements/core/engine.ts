import { derive, localDay, type SessionState } from "./facts.ts";
import type { Store } from "./store.ts";
import type { Achievement, Category, Pool, Rarity, Signal, Unlock } from "./types.ts";

export interface Engine {
	handle(signal: Signal, session: SessionState, now: Date, seen?: boolean): Unlock[];
	progress(a: Achievement, session: SessionState): { have: number; need: number } | undefined;
}

const META_KEYS = ["firstPromptAt", "lastPromptAt", "lastActiveDay", "dayStreak", "daySessions"] as const;
const MAIN: Category[] = ["first-steps", "craft", "shipping", "quality", "sessions", "style", "meta"];
const RARITIES: Rarity[] = ["common", "rare", "epic", "legendary"];
const DAY = 86_400_000;

// one pass over the unlocked set, so every meta rule but `all` reads a number instead of scanning the catalog
interface Tally {
	roasts: number; core: number; legendary: number;
	vis: Map<string, number>; cat: Map<string, number>; rar: Map<string, number>;
	today: number; days: Set<string>; first: number; last: number;
}

function tally(catalog: Achievement[], done: ReadonlySet<string>, when: ReadonlyMap<string, number>, now: Date): Tally {
	const t: Tally = { roasts: 0, core: 0, legendary: 0, vis: new Map(), cat: new Map(), rar: new Map(), today: 0, days: new Set(), first: Infinity, last: -Infinity };
	const inc = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
	const today = localDay(now);
	for (const a of catalog) {
		if (!done.has(a.id)) continue;
		if (a.roast) {
			t.roasts++;
			continue;
		}
		t.core++;
		if (a.rarity === "legendary" && a.category !== "meta") t.legendary++;
		inc(t.vis, a.visibility);
		inc(t.cat, a.category);
		inc(t.rar, a.rarity);
		const at = when.get(a.id);
		if (at === undefined) continue;
		const day = localDay(new Date(at));
		t.days.add(day);
		if (day === today) t.today++;
		t.first = Math.min(t.first, at);
		t.last = Math.max(t.last, at);
	}
	return t;
}

function poolCount(t: Tally, pool: Pool): number {
	switch (pool) {
		case "roasts": return t.roasts;
		case "core": return t.core;
		case "legendary": return t.legendary;
		case "secret": case "hinted": return t.vis.get(pool) ?? 0;
		case "common": case "rare": case "epic": return t.rar.get(pool) ?? 0;
		default: return t.cat.get(pool) ?? 0;
	}
}

function streak(days: Set<string>, now: Date): number {
	let n = 0;
	const d = new Date(now);
	while (days.has(localDay(d))) {
		n++;
		d.setDate(d.getDate() - 1);
	}
	return n;
}

export function createEngine({ store, catalog, roasts }: { store: Store; catalog: Achievement[]; roasts: boolean }): Engine {
	const active = catalog.filter((a) => roasts || !a.roast);
	const core = catalog.filter((a) => !a.roast);
	const lit = (facts: string[]) => facts.filter((f) => store.get(f) >= 1).length;

	// ctx carries the counts that only this handle call knows
	function metaHolds(a: Achievement, t: Tally, done: Set<string>, ctx: { now: Date; session: number; signal: number }): boolean {
		const r = a.rule;
		if (!("meta" in r)) return false;
		switch (r.meta) {
			case "count":
				return poolCount(t, r.of) >= r.gte;
			case "all": {
				const of = r.of;
				const scope = of === undefined ? core : catalog.filter((c) => c.category === of);
				return scope.every((c) => c === a || done.has(c.id));
			}
			case "each": {
				const by = r.by === "category" ? MAIN.map((c) => t.cat.get(c) ?? 0) : RARITIES.map((c) => t.rar.get(c) ?? 0);
				return Math.min(...by) >= r.gte;
			}
			case "window":
				return (r.span === "session" ? ctx.session : r.span === "signal" ? ctx.signal : t.today) >= r.gte;
			case "streak":
				return streak(t.days, ctx.now) >= r.gte;
			case "span":
				return t.last - t.first >= r.days * DAY;
		}
	}

	return {
		handle(signal, session, now, seen = true) {
			// derive mutates session state ahead of COMMIT; a rolled-back tx (lock timeout) can lose a once-per-session fact
			return store.tx(() => {
				const raw = Object.fromEntries(META_KEYS.map((k) => [k, store.getMeta(k)]));
				const { facts, amounts, meta } = derive(signal, session, {
					now,
					meta: {
						firstPromptAt: raw.firstPromptAt === undefined ? undefined : Number(raw.firstPromptAt),
						lastPromptAt: raw.lastPromptAt === undefined ? undefined : Number(raw.lastPromptAt),
						lastActiveDay: raw.lastActiveDay,
						dayStreak: raw.dayStreak === undefined ? undefined : Number(raw.dayStreak),
						daySessions: raw.daySessions,
					},
				});
				for (const [k, v] of Object.entries(meta)) store.setMeta(k, v);
				const life = store.bump(facts);
				for (const f of facts) session.counts.set(f, (session.counts.get(f) ?? 0) + 1);
				for (const [k, n] of Object.entries(amounts)) {
					life.set(k, store.add(k, n));
					session.counts.set(k, (session.counts.get(k) ?? 0) + n);
				}

				const when = new Map([...store.unlocked()].map(([id, u]) => [id, u.at]));
				const done = new Set(when.keys());
				const out: Unlock[] = [];
				const at = now.getTime();
				const ctx = { now, session: session.unlocks, signal: 0 };
				const grant = (a: Achievement) => {
					done.add(a.id);
					if (!store.unlock(a.id, at, seen)) return;
					when.set(a.id, at);
					out.push({ id: a.id, at });
					if (a.roast) return;
					session.unlocks++;
					ctx.session++;
					ctx.signal++;
				};
				for (const a of active) {
					const r = a.rule;
					if (done.has(a.id)) continue;
					if ("fact" in r) {
						if (!life.has(r.fact)) continue;
						const have = r.scope === "life" ? life.get(r.fact)! : (session.counts.get(r.fact) ?? 0);
						if (have >= r.gte) grant(a);
					} else if ("any" in r && r.any.some((f) => life.has(f)) && lit(r.any) >= r.gte) grant(a);
				}
				// terminates: every pass that grants grows done, and a pass granting nothing ends the loop
				for (;;) {
					const t = tally(catalog, done, when, now);
					const hits = active.filter((a) => !done.has(a.id) && metaHolds(a, t, done, ctx));
					if (hits.length === 0) break;
					hits.forEach(grant);
				}
				return out;
			});
		},
		progress(a, session) {
			const r = a.rule;
			const bar = (have: number, need: number) => ({ have: Math.min(have, need), need });
			if ("fact" in r) return bar(r.scope === "life" ? store.get(r.fact) : (session.counts.get(r.fact) ?? 0), r.gte);
			if ("any" in r) return bar(lit(r.any), r.gte);
			if (r.meta === "count") {
				const u = store.unlocked();
				return bar(poolCount(tally(catalog, new Set(u.keys()), new Map(), new Date()), r.of), r.gte);
			}
			return undefined;
		},
	};
}
