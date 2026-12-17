import { createHash } from "node:crypto";
import type { Env, SessionState } from "../facts.ts";

export const DAY = 86_400_000;
export const HOUR = 3_600_000;
export const MINUTE = 60_000;

export const sha1 = (s: string) => createHash("sha1").update(s).digest("hex");

export function localDay(d: Date): string {
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export interface Ctx {
	s: SessionState;
	env: Env;
	now: number;
	hour: number;
	day: number;
	facts: Set<string>;
	amounts: Record<string, number>;
	meta: Record<string, string>;
	sc(k: string): number;
	once(k: string): void;
	add(...ks: string[]): void;
	amount(k: string, n: number): void;
}
