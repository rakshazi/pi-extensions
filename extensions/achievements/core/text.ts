import { analyzePrompt } from "./classify.ts";

type Row = [fact: string, test: (t: string, stop: string) => boolean];

const re = (r: RegExp): Row[1] => (t) => r.test(t);
const words = (t: string) => (t.trim() ? t.trim().split(/\s+/).length : 0);
const count = (t: string, r: RegExp) => t.match(r)?.length ?? 0;
function foreign(t: string, min: number): boolean {
	const letters = count(t, /\p{L}/gu);
	return letters >= min && letters - count(t, /\p{Script=Latin}/gu) >= letters / 2;
}
const EMOJI = /[\u{1F300}-\u{1FAFF}]/u;

export const PROMPT: readonly Row[] = [
	["prompt.hi", re(/^\s*(hi|hello|hey|yo|good (morning|evening))\b/i)],
	["prompt.lol", re(/\b(lol|lmao|rofl|(ha){2,}|xd)\b/i)],
	["prompt.smiley", re(/[:;]-?[)D(P]|\^_?\^/i)],
	["prompt.emoji", re(EMOJI)],
	["prompt.url", re(/https?:\/\//i)],
	["prompt.code", re(/```/)],
	["prompt.paste", (t) => t.length >= 3000],
	["prompt.one", (t) => words(t) === 1],
	["prompt.go", re(/^(continue|go on|proceed|go|yes|ok|okay|y|do it|lgtm|next|ship it)\W*$/i)],
	["prompt.no", re(/^\s*(no|nope|stop|wait|hold on)\b/i)],
	["prompt.again", re(/\b(again|still)\b/i)],
	["prompt.wrong", re(/\b(wrong|incorrect|broken|doesn.t work|not working)\b/i)],
	["prompt.praise", re(/\b(good|great|nice|perfect|awesome|love it|well done|good job)\b/i)],
	["prompt.simple", re(/\b(simple|easy|trivial|obvious(ly)?)\b/i)],
	["prompt.asap", re(/\b(asap|urgent|hurry|right now)\b/i)],
	["prompt.sorry", re(/\b(sorry|my bad|oops)\b/i)],
	["prompt.why", re(/^\s*why\b/i)],
	["prompt.dots", re(/\.\.\.|…/)],
	["prompt.bang", re(/!!!|\?\?/)],
	["prompt.lower", (t) => words(t) >= 10 && !/\p{Lu}/u.test(t)],
	["prompt.foreign", (t) => foreign(t, 10)],
	["prompt.threat", re(/\b(or else|you.re fired|i will (delete|replace|uninstall) you)\b/i)],
	["prompt.bribe", re(/\b(tip|bonus|reward)\b.*\$\d|\$\d+.*\btip\b/i)],
	["prompt.think", re(/\b(ultrathink|think (hard|harder|carefully|deeply))\b/i)],
	["prompt.dont", (t) => count(t, /\b(don.t|do not|never)\b/gi) >= 3],
	["prompt.fixit", re(/^(fix|fix it|just fix it|make it work)\W*$/i)],
	["prompt.spec", (t) => count(t, /^\s*(\d+[.)]|[-*•])\s/gm) >= 3],
	["prompt.achievement", re(/\bachievements?\b/i)],
];

export const AGENT: readonly Row[] = [
	["agent.sorry", re(/\b(i apologi[sz]e|my apologies|sorry)\b/i)],
	["agent.right", re(/you.re (absolutely |completely |totally |quite )?right/i)],
	["agent.letme", re(/(^|\n)\s*let me\b/i)],
	["agent.verify", re(/let me (verify|check|confirm|double.check)/i)],
	["agent.emoji", re(/[\u{1F300}-\u{1FAFF}\u2705\u274C\u2728]/u)],
	["agent.kaomoji", re(/\b(nya+|uwu|owo)\b|>_<|\^_\^|[(（][^()\n]{0,6}[ᴗω°•ಠ╥≧≦⌒´｀╯ツ◕‿ಥ｡ᵔ◡˘≖益][^()\n]{0,8}[)）]/iu)],
	["agent.perfect", re(/\bperfect[!.]/i)],
	["agent.great", re(/\bgreat (question|catch|point|idea)/i)],
	["agent.shouldwork", re(/should (now )?(work|be fixed|pass)/i)],
	["agent.seeissue", re(/i (see|found) the (issue|problem|bug)/i)],
	["agent.actually", re(/(^|\n)\s*(actually|wait)[,.]/i)],
	["agent.oops", re(/\b(oops|whoops|my mistake|my bad)\b/i)],
	["agent.dash", re(/\u2014/)],
	["agent.slop", re(/\b(d[e]lve|tap[e]stry|s[e]amless(ly)?|load.b[e]aring|leverage|utilize|comprehensive|crucial)\b/i)],
	["agent.summary", re(/\b(in summary|to summarize|in conclusion|tl;dr)\b/i)],
	["agent.certainly", re(/(^|\n)\s*(certainly|sure|absolutely|of course)[!,.]/i)],
	["agent.hope", re(/hope this helps|let me know if/i)],
	["agent.asanai", re(/\bas an ai\b/i)],
	["agent.cant", re(/\bi (can.t|cannot|am unable to)\b/i)],
	["agent.table", re(/^\|.+\|\s*$/m)],
	["agent.heading", re(/^#{1,3} /m)],
	["agent.code", re(/```/)],
	["agent.bold", (t) => count(t, /\*\*[^*\n]+\*\*/g) >= 5],
	["agent.list", (t) => count(t, /^\s*([-*]|\d+\.) /gm) >= 12],
	["agent.question", (t) => t.trim().endsWith("?")],
	["agent.swear", (t) => analyzePrompt(t.replace(/^\s*\/+/, "")).swear],
	["agent.caps", (t) => analyzePrompt(t.replace(/^\s*\/+/, "")).caps],
	["agent.done", re(/\ball done\b|\bdone[!.]|✅/i)],
	["agent.essay", (t) => words(t) >= 600],
	["agent.terse", (t, stop) => stop === "stop" && words(t) <= 3],
	["agent.foreign", (t) => foreign(t, 20)],
];

// slash prompts only earn the slash facts
export function promptFacts(text: string): string[] {
	const t = text.trim();
	if (t.startsWith("/")) return t.startsWith("/skill:") ? ["prompt.slash", "prompt.skill"] : ["prompt.slash"];
	return PROMPT.filter(([, test]) => test(t, "")).map(([f]) => f);
}

export function agentFacts(text: string, stop: string): string[] {
	if (!text.trim()) return [];
	return AGENT.filter(([, test]) => test(text, stop)).map(([f]) => f);
}
