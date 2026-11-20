import * as fs from "node:fs";
import * as path from "node:path";

// Plan file creation and the plan checker; check.test.ts pins the rule order and every message.

export interface CheckResult {
	fails: string[];
	notes: string[];
	steps: number;
}

type PlanRecord =
	| { kind: "F"; line: number; msg: string }
	| { kind: "S"; step: number; line: number }
	| { kind: "C"; line: number; step: number; tok: string; isNew: boolean }
	| { kind: "U"; line: number; text: string };

const SECTIONS = ["Context", "Approach", "Verification", "Review", "Assumptions"];
const RISKY =
	/(^|[^a-z])(auth([^o]|$)|login|passw|token|secret|credential|oidc|oauth|sso|jwt|cookie|session|webhook|payment|checkout|refund|billing|endpoint|handler|route|upload|user input|request body|query param|sql|permission)/;
const CONVERSATION =
	/as discussed|as agreed|we discussed|we agreed|(option|approach) (we|you) chose|as you said|as mentioned (earlier|above|before)|per our (conversation|discussion)|in (this|the|our) conversation/;
const CITATION = /^[A-Za-z0-9_.@+/-]+(:[0-9]+(-[0-9]+)?)?$/;

export function startPlan(
	slug: string,
	planDir: string,
	root: string,
	template: string,
	today: string,
): { path: string; existing: boolean } {
	if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) || slug.length > 48) {
		throw new Error(`bad slug '${slug}'. Use 2 to 5 lowercase words joined by hyphens, then call plan_start again.`);
	}
	const dir = path.resolve(planDir);
	fs.mkdirSync(dir, { recursive: true });
	const pattern = new RegExp(`^[0-9]{4}-[0-9]{2}-[0-9]{2}-${slug}\\.md$`);
	const found = fs.readdirSync(dir).filter((name) => pattern.test(name)).sort();
	if (found.length > 0) return { path: path.join(dir, found[found.length - 1]), existing: true };
	const plan = path.join(dir, `${today}-${slug}.md`);
	const body = template
		.replace(/\n+$/, "")
		.replaceAll("@SLUG@", () => slug)
		.replaceAll("@WORKDIR@", () => root)
		.replaceAll("@PLAN@", () => plan);
	fs.writeFileSync(plan, `${body}\n`);
	return { path: plan, existing: false };
}

function scan(planText: string): { records: PlanRecord[]; steps: number } {
	const lines = planText.split("\n");
	if (lines[lines.length - 1] === "") lines.pop();
	const records: PlanRecord[] = [];
	const fail = (line: number, msg: string) => records.push({ kind: "F", line, msg });
	const seen = new Map<string, number>();
	const filled = new Set<string>();
	let fence = false;
	let sec = "";
	let step = 0;
	let last = 0;
	let nsteps = 0;
	let blocks = 0;
	let expects = 0;
	let riskline = 0;
	let riskword = "";
	let general = false;
	let secline = 0;
	let secno = false;

	lines.forEach((line, i) => {
		const nr = i + 1;
		if (/^[ \t]*(```|~~~)/.test(line)) {
			fence = !fence;
			if (fence && sec === "Verification") blocks++;
			if (sec !== "") filled.add(sec);
			return;
		}
		if (fence) return;
		if (/^## /.test(line)) {
			sec = line.replace(/^## +/, "").replace(/[ \t]+$/, "");
			step = 0;
			const idx = SECTIONS.indexOf(sec) + 1;
			if (idx === 0) {
				fail(nr, `section "## ${sec}" is not allowed: delete the heading and move what the implementer needs into the step it belongs to`);
				sec = "";
				return;
			}
			const count = seen.get(sec) ?? 0;
			seen.set(sec, count + 1);
			if (count > 0) fail(nr, `section "## ${sec}" appears twice: merge the two`);
			if (idx < last) fail(nr, "sections are out of order: keep Context, Approach, Verification, Review, Assumptions");
			last = idx;
			return;
		}
		if (sec === "Approach" && !riskline) {
			const m = line.toLowerCase().match(RISKY);
			if (m) {
				riskline = nr;
				riskword = m[0].replace(/^[^a-z]/, "").replace(/[^a-z ]$/, "");
			}
		}
		if (/^### /.test(line) && sec === "Approach") {
			nsteps++;
			step = nsteps;
			if (!new RegExp(`^### ${nsteps}\\. +[^ ]`).test(line)) fail(nr, `step heading must read "### ${nsteps}. Title"`);
			records.push({ kind: "S", step, line: nr });
			return;
		}
		if (/^#+ /.test(line)) return;
		if (line.includes("<!--")) {
			if (sec === "Review") {
				secline = nr;
				fail(nr, "template comment left in the plan: replace the comment with yes or no and the reason");
			} else fail(nr, "template comment left in the plan: delete this line");
			return;
		}
		if (/^[ \t]*$/.test(line)) return;
		if (sec === "Review" && /^- `reviewer`: yes/.test(line)) general = true;
		if (sec === "Review" && /^- `security-reviewer`: (yes|no)([ ,.:;]|$)/.test(line)) {
			secline = nr;
			secno = /: no/.test(line);
		}

		if (sec !== "") filled.add(sec);
		const prose = line.replace(/`[^`]*`/g, "");
		const low = prose.toLowerCase();
		if (/(^|[^A-Za-z])(TODO|TBD|FIXME)([^A-Za-z]|$)/.test(prose) || prose.includes("???")) {
			fail(nr, "open decision: decide it now and write the decision");
		}
		if (CONVERSATION.test(low)) {
			fail(nr, "this points at the conversation, which the implementer never saw: state the choice and its reason here");
		}
		if (low.includes("unverified")) records.push({ kind: "U", line: nr, text: line });
		if (sec === "Verification" && /^[-*> \t]*Expect:/.test(line)) expects++;
		for (const m of line.matchAll(/`([^`]+)`/g)) {
			const tok = m[1];
			if (!CITATION.test(tok)) continue;
			const after = line.slice((m.index ?? 0) + m[0].length);
			records.push({ kind: "C", line: nr, step, tok, isNew: after.startsWith(" (new)") });
		}
	});

	for (const want of SECTIONS) {
		if (!seen.has(want)) fail(0, `section "## ${want}" is missing: add it`);
		else if (!filled.has(want)) fail(0, `section "## ${want}" is empty: write it`);
	}
	if (seen.has("Review")) {
		if (!general) fail(0, 'Review lost its line "- `reviewer`: yes.": put it back');
		if (!secline) {
			fail(0, 'Review needs a line "- `security-reviewer`: yes" or "- `security-reviewer`: no", followed by the reason');
		} else if (secno && riskline) fail(secline, `line ${riskline} mentions "${riskword}": write yes for security-reviewer`);
	}
	if (seen.has("Approach") && nsteps === 0) fail(0, 'Approach has no steps: write each change as "### 1. Title"');
	if (seen.has("Verification")) {
		if (!blocks) fail(0, "Verification has no command: put each command in a fenced code block");
		if (!expects) {
			fail(0, 'Verification never says what to expect: after each command add a line starting "Expect:" with the output that proves the new behaviour');
		}
	}
	return { records, steps: nsteps };
}

function statOf(p: string): fs.Stats | undefined {
	try {
		return fs.statSync(p);
	} catch {
		return undefined;
	}
}

export function checkPlan(planText: string, root: string): CheckResult {
	const { records, steps } = scan(planText);
	const fails: string[] = [];
	const notes: string[] = [];
	const isNew = new Set<string>();
	const target = new Set<number>();
	const stepLine = new Map<number, number>();
	for (const r of records) if (r.kind === "C" && r.isNew) isNew.add(r.tok.split(":")[0]);

	// One pass in record order: citation failures land among the line failures.
	for (const r of records) {
		if (r.kind === "F") fails.push(r.line === 0 ? `FAIL ${r.msg}` : `FAIL line ${r.line}: ${r.msg}`);
		else if (r.kind === "S") stepLine.set(r.step, r.line);
		else if (r.kind === "U") notes.push(`UNVERIFIED line ${r.line}: ${r.text}`);
		else {
			const p = r.tok.split(":")[0];
			const n = r.tok.slice(p.length).split(/[:-]/).pop() ?? "";
			const file = p.startsWith("/") ? p : `${root}/${p}`;
			const st = statOf(file);
			if (st && /[A-Za-z0-9]/.test(p)) {
				target.add(r.step);
				if (n !== "" && st.isFile()) {
					let count = 0;
					try {
						for (const byte of fs.readFileSync(file)) if (byte === 10) count++;
					} catch {}
					if (Number(n) > count + 1) {
						fails.push(`FAIL line ${r.line}: \`${r.tok}\` points past the end of the file: read the file and fix the line number`);
					}
				}
			} else if (isNew.has(p)) {
				target.add(r.step);
			} else if (
				p.includes("/") &&
				/\.[A-Za-z][A-Za-z0-9]*$/.test(p) &&
				(p.startsWith(`${root}/`) || (!p.startsWith("/") && statOf(`${root}/${p.split("/")[0]}`)?.isDirectory()))
			) {
				fails.push(
					`FAIL line ${r.line}: \`${p}\` does not exist under ${root}: fix the path, or write (new) right after it when this plan creates it`,
				);
			}
		}
	}
	for (let s = 1; s <= steps; s++) {
		if (!target.has(s)) {
			fails.push(`FAIL line ${stepLine.get(s)}: step ${s} names no file: name the exact file it edits, in backticks, as a path from the workdir`);
		}
	}
	return { fails, notes, steps };
}
