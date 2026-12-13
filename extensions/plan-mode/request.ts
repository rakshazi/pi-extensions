// The user's own words in the plan: plan_start and plan_submit write this block, the model never does.

export const REQUEST = "Request, in the user's words:";
export const ANSWERS = "The user's answers and later messages:";
const ANSWERED = "User has answered your questions:";
const CONTINUE = /\s*You can now continue with the user's answers in mind\.$/;

function quote(text: string): string {
	return text
		.trim()
		.split("\n")
		.map((line) => (line.trim() === "" ? ">" : `> ${line}`))
		.join("\n");
}

// The answers inside an ask_user_question result; empty when the user declined or the tool failed.
export function answerText(toolResult: string): string {
	const result = toolResult.trim();
	return result.startsWith(ANSWERED) ? result.slice(ANSWERED.length).replace(CONTINUE, "").trim() : "";
}

export function requestBlock(request: string | undefined, answers: string[]): string {
	if (!request?.trim()) return "";
	const said = answers.filter((a) => a.trim() !== "");
	const parts = [REQUEST, quote(request)];
	if (said.length > 0) parts.push(ANSWERS, said.map(quote).join("\n>\n"));
	return parts.join("\n\n");
}

// Puts the block first under "## Context" and drops every other quote there, so a retyped request cannot stay.
export function withRequest(plan: string, block: string): string {
	if (block === "" || plan.includes(`## Context\n\n${block}\n\n`)) return plan;
	const lines = plan.split("\n");
	const head = lines.findIndex((line) => /^## Context\s*$/.test(line));
	if (head < 0) return plan;
	let end = lines.findIndex((line, i) => i > head && /^## /.test(line));
	if (end < 0) end = lines.length;
	const body = lines
		.slice(head + 1, end)
		.filter((line) => !line.startsWith(">") && line !== REQUEST && line !== ANSWERS)
		.join("\n")
		.trim();
	const section = ["## Context", "", block, "", ...(body ? [body, ""] : [])];
	return [...lines.slice(0, head), ...section, ...lines.slice(end)].join("\n");
}

const DECISIONS = "Decided before planning and shown to the user. Each line is marked KEPT, or CHANGED with the reason:";
export const UNMARKED = "- UNMARKED: ";

// The bullets under "Deciding myself" in the model's reply, without their dashes; undefined without that part.
export function decisionLines(reply: string): string[] | undefined {
	const lines = reply.split("\n");
	const head = lines.findIndex((line) => /^[\s*#_]*Deciding myself\b/i.test(line));
	if (head < 0) return undefined;
	const out: string[] = [];
	for (const line of lines.slice(head + 1)) {
		const bullet = line.match(/^[-*]\s+(.+?)\s*$/);
		if (bullet) out.push(bullet[1]);
		// an indented line continues the bullet above it
		else if (/^\s+\S/.test(line) && out.length > 0) out[out.length - 1] += ` ${line.trim()}`;
		else if (line.trim() !== "") break;
	}
	return out;
}

// Adds every decision the Assumptions section does not hold yet, unmarked, so a deleted one comes back.
export function withDecisions(plan: string, decisions: string[]): string {
	const lines = plan.split("\n");
	const head = lines.findIndex((line) => /^## Assumptions\s*$/.test(line));
	if (head < 0) return plan;
	let end = lines.findIndex((line, i) => i > head && /^## /.test(line));
	if (end < 0) end = lines.length;
	const body = lines.slice(head + 1, end);
	// a decision counts only on a line that carries a marker, so dropping the marker brings it back unmarked
	const held = body.flatMap((line) => line.match(/^- (?:KEPT|CHANGED|UNMARKED)\b[^:]*:\s*(.*)$/)?.[1] ?? []);
	const missing = decisions.filter((d) => !held.some((text) => text.startsWith(d)));
	if (missing.length === 0) return plan;
	const rest = body.filter((line) => line !== DECISIONS && line.trim() !== "None.").join("\n").trim();
	const section = ["## Assumptions", "", DECISIONS, "", ...missing.map((d) => UNMARKED + d), ...(rest ? ["", rest] : [])];
	const tail = lines.slice(end);
	return [...lines.slice(0, head), ...section, ...(tail.length > 0 ? ["", ...tail] : [""])].join("\n");
}
