import type { Achievement } from "../core/types.ts";
import { CRAFT } from "./craft.ts";
import { FIRST_STEPS } from "./first-steps.ts";
import { META } from "./meta.ts";
import { QUALITY } from "./quality.ts";
import { ROASTS } from "./roasts.ts";
import { SESSIONS } from "./sessions.ts";
import { SHIPPING } from "./shipping.ts";
import { STYLE } from "./style.ts";

export const CATALOG: Achievement[] = [...FIRST_STEPS, ...CRAFT, ...SHIPPING, ...QUALITY, ...SESSIONS, ...STYLE, ...META, ...ROASTS];

export const byId = new Map(CATALOG.map((a) => [a.id, a]));
