import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface Store {
	bump(keys: string[]): Map<string, number>;
	add(key: string, n: number): number;
	get(key: string): number;
	unlock(id: string, at: number, seen: boolean): boolean;
	unlocked(): Map<string, { at: number; seen: boolean }>;
	markSeen(ids: string[]): string[];
	getMeta(key: string): string | undefined;
	setMeta(key: string, value: string): void;
	tx<T>(fn: () => T): T;
	close(): void;
}

export function openStore(dir: string): Store {
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	const db = new DatabaseSync(join(dir, "state.sqlite"));
	db.exec("PRAGMA busy_timeout = 2000");
	db.exec("PRAGMA journal_mode = WAL");
	db.exec(`
		CREATE TABLE IF NOT EXISTS counters (key TEXT PRIMARY KEY, value INTEGER NOT NULL);
		CREATE TABLE IF NOT EXISTS unlocks  (id TEXT PRIMARY KEY, at INTEGER NOT NULL, seen INTEGER NOT NULL);
		CREATE TABLE IF NOT EXISTS meta     (key TEXT PRIMARY KEY, value TEXT NOT NULL);
	`);
	const add = db.prepare(
		"INSERT INTO counters (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = value + excluded.value RETURNING value",
	);
	const get = db.prepare("SELECT value FROM counters WHERE key = ?");
	const unlock = db.prepare("INSERT OR IGNORE INTO unlocks (id, at, seen) VALUES (?, ?, ?)");
	const unlocked = db.prepare("SELECT id, at, seen FROM unlocks");
	const seen = db.prepare("UPDATE unlocks SET seen = 1 WHERE id = ? AND seen = 0");
	const getMeta = db.prepare("SELECT value FROM meta WHERE key = ?");
	const setMeta = db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");

	return {
		bump(keys) {
			const out = new Map<string, number>();
			for (const k of keys) out.set(k, Number(add.get(k, 1)?.value));
			return out;
		},
		add(key, n) {
			return Number(add.get(key, n)?.value);
		},
		get(key) {
			return Number(get.get(key)?.value ?? 0);
		},
		unlock(id, at, isSeen) {
			return Number(unlock.run(id, at, isSeen ? 1 : 0).changes) === 1;
		},
		unlocked() {
			const out = new Map<string, { at: number; seen: boolean }>();
			for (const r of unlocked.all()) out.set(String(r.id), { at: Number(r.at), seen: Number(r.seen) === 1 });
			return out;
		},
		// a claim: only the process whose UPDATE flipped the row celebrates it
		markSeen(ids) {
			return ids.filter((id) => Number(seen.run(id).changes) === 1);
		},
		getMeta(key) {
			const row = getMeta.get(key);
			return row ? String(row.value) : undefined;
		},
		setMeta(key, value) {
			setMeta.run(key, value);
		},
		tx(fn) {
			db.exec("BEGIN IMMEDIATE");
			try {
				const r = fn();
				db.exec("COMMIT");
				return r;
			} catch (e) {
				db.exec("ROLLBACK");
				throw e;
			}
		},
		close() {
			db.close();
		},
	};
}
