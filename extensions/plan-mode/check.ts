import * as fs from "node:fs";
import * as path from "node:path";
import type { ImplementationReviewer } from "./config.ts";
import { ANSWERS, REQUEST } from "./request.ts";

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
	| { kind: "B"; line: number; action: string; path: string; isNew: boolean }
	| { kind: "U"; line: number; text: string };

const SECTIONS = ["Context", "Verified facts", "Blast radius", "Approach", "Verification", "Review", "Assumptions"];
const BLAST_ACTIONS: Record<string, boolean> = {
	Add: true,
	Modify: true,
	Delete: true,
	Test: true,
	Docs: true,
	Regen: true,
};
const RISKY =
	/(^|[^a-z])(auth([^o]|$)|login|passw|token|secret|credential|oidc|oauth|sso|jwt|cookie|session|webhook|payment|checkout|refund|billing|endpoint|handler|route|upload|user input|request body|query param|sql|permission)/;
const CONVERSATION =
	/as discussed|as agreed|we discussed|we agreed|(option|approach) (we|you) chose|as you said|as mentioned (earlier|above|before)|per our (conversation|discussion)|in (this|the|our) conversation/;
const CITATION = /^[A-Za-z0-9_.@+/-]+(:[0-9]+(-[0-9]+)?)?$/;

function pushCitations(records: PlanRecord[], line: string, nr: number, step: number): void {
	for (const m of line.matchAll(/`([^`]+)`/g)) {
		const tok = m[1];
		if (!CITATION.test(tok)) continue;
		const after = line.slice((m.index ?? 0) + m[0].length);
		records.push({ kind: "C", line: nr, step, tok, isNew: after.startsWith(" (new)") });
	}
}

export function renderReviewers(reviewers: ImplementationReviewer[]): string {
	if (reviewers.length === 0) return "No implementation reviewers are configured in `plan.imp_reviewers`.";
	return reviewers.map((r) => `- \`${r.name}\`: replace this answer with yes, or no and the reason. ${r.description}`).join("\n");
}

export function startPlan(
	slug: string,
	planDir: string,
	root: string,
	template: string,
	today: string,
	reviewers: ImplementationReviewer[],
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
		.replaceAll("@PLAN@", () => plan)
		.replaceAll("@REVIEWERS@", () => renderReviewers(reviewers));
	fs.writeFileSync(plan, `${body}\n`);
	return { path: plan, existing: false };
}

function scan(planText: string, reviewers: string[]): { records: PlanRecord[]; steps: number } {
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
	let blastRows = 0;
	let riskline = 0;
	let riskword = "";
	let codeRows = 0;
	let reviewerNo = 0;
	const answered = new Map<string, number>();
	let securityNo = 0;

	lines.forEach((line, i) => {
		const nr = i + 1;
		if (/^[ \t]*(```|~~~)/.test(line)) {
			fence = !fence;
			if (fence && sec === "Verification") blocks++;
			if (sec !== "") filled.add(sec);
			return;
		}
		if (fence) return;
		// the user's words and their two labels, written under Context by plan_start, are no plan prose
		if (sec === "Context" && (line.startsWith(">") || line === REQUEST || line === ANSWERS)) return;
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
			if (idx < last) fail(nr, "sections are out of order: keep Context, Verified facts, Blast radius, Approach, Verification, Review, Assumptions");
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
			if (!new RegExp(`^### ${nsteps}\\. \\[(Add|Modify|Delete|Test|Docs|Regen|Verify|Commit)\\] .+`).test(line)) {
				fail(nr, 'step heading must read "### <n>. [Modify] Title" with Add, Modify, Delete, Test, Docs, Regen, Verify or Commit');
			}
			records.push({ kind: "S", step, line: nr });
			pushCitations(records, line, nr, step);
			return;
		}
		if (/^#+ /.test(line)) return;
		if (line.includes("<!--")) {
			if (sec === "Review") {
				fail(nr, "template comment left in the plan: replace the comment with yes or no and the reason");
			} else fail(nr, "template comment left in the plan: delete this line");
			return;
		}
		if (/^[ \t]*$/.test(line)) return;
		let blastRow = false;
		if (sec === "Blast radius") {
			const trimmed = line.trim();
			if (/^\|\s*Action\s*\|/.test(trimmed) || /^\|[\s:|-]+\|$/.test(trimmed)) {
				filled.add(sec);
				return;
			}
			const row = line.match(/^\|\s*([^|]+?)\s*\|\s*`([^`]+)`( \(new\))?\s*\|/);
			if (row) {
				blastRows++;
				const action = row[1].trim();
				if (!BLAST_ACTIONS[action]) {
					fail(nr, `blast radius action "${action}" is not one of Add, Modify, Delete, Test, Docs, Regen: fix the Action cell`);
				}
				records.push({ kind: "B", line: nr, action, path: row[2], isNew: row[3] !== undefined });
				if (action !== "Docs") codeRows++;
				blastRow = true;
			} else {
				fail(nr, 'Blast radius row must read "| Action | path | notes |" with the path in backticks: fix the row');
				filled.add(sec);
				return;
			}
		}
		if (sec === "Review") {
			const m = line.match(/^- `([^`]+)`: (.*)$/);
			if (m && reviewers.includes(m[1])) {
				const name = m[1];
				const answer = m[2];
				if (answered.has(name)) {
					fail(nr, `the "${name}" line appears twice: keep one`);
				} else {
					answered.set(name, nr);
					if (!/^yes([.,:;]|$)/.test(answer) && !/^no, \S/.test(answer)) {
						fail(nr, `the "${name}" line must read "- \`${name}\`: yes" or "- \`${name}\`: no, reason"`);
					}
					if (name === "security-reviewer" && /^no([.,:;]|$)/.test(answer)) securityNo = nr;
					if (name === "reviewer" && /^no([.,:;]|$)/.test(answer)) reviewerNo = nr;
				}
			}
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
		if (sec === "Assumptions" && line.startsWith("- UNMARKED: ")) {
			fail(nr, "this decision was shown to the user before planning: replace UNMARKED with KEPT when the plan follows it, or with CHANGED and add the reason at the end of the line");
		}
		if (low.includes("unverified")) records.push({ kind: "U", line: nr, text: line });
		if (sec === "Verification" && /^[-*> \t]*Expect:/.test(line)) expects++;
		if (!blastRow) {
			pushCitations(records, line, nr, step);
		}
	});

	for (const want of SECTIONS) {
		if (!seen.has(want)) fail(0, `section "## ${want}" is missing: add it`);
		else if (!filled.has(want)) fail(0, `section "## ${want}" is empty: write it`);
	}
	if (seen.has("Blast radius") && blastRows === 0) {
		fail(0, "Blast radius has no rows: add one row per file the plan touches");
	}
	if (seen.has("Review")) {
		for (const name of reviewers) {
			if (!answered.has(name)) {
				fail(0, `Review has no line for "${name}": add "- \`${name}\`: yes" or "- \`${name}\`: no, reason"`);
			}
		}
		if (securityNo && riskline) fail(securityNo, `line ${riskline} mentions "${riskword}": write yes for security-reviewer`);
		if (reviewerNo && codeRows > 0) fail(reviewerNo, 'the "reviewer" line is no, but the plan changes code: answer yes');
	}
	if (seen.has("Approach") && nsteps === 0) fail(0, 'Approach has no steps: write each change as "### 1. [Modify] Title"');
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

function checkCitation(tok: string, isNew: boolean, line: number, root: string): { failure?: string; resolved: boolean } {
	const p = tok.split(":")[0];
	const n = tok.slice(p.length).split(/[:-]/).pop() ?? "";
	const file = p.startsWith("/") ? p : `${root}/${p}`;
	const st = statOf(file);
	if (st && /[A-Za-z0-9]/.test(p)) {
		if (n !== "" && st.isFile()) {
			let count = 0;
			try {
				for (const byte of fs.readFileSync(file)) if (byte === 10) count++;
			} catch {}
			if (Number(n) > count + 1) {
				return {
					failure: `line ${line}: \`${tok}\` points past the end of the file: read the file and fix the line number`,
					resolved: true,
				};
			}
		}
		return { resolved: true };
	}
	if (isNew) return { resolved: true };
	if (
		p.includes("/") &&
		/\.[A-Za-z][A-Za-z0-9]*$/.test(p) &&
		(p.startsWith(`${root}/`) || (!p.startsWith("/") && statOf(`${root}/${p.split("/")[0]}`)?.isDirectory()))
	) {
		return {
			failure: `line ${line}: \`${p}\` does not exist under ${root}: fix the path, or write (new) right after it when this plan creates it`,
			resolved: false,
		};
	}
	return { resolved: false };
}

export function checkPlan(planText: string, root: string, reviewers: string[]): CheckResult {
	const { records, steps } = scan(planText, reviewers);
	const fails: string[] = [];
	const notes: string[] = [];
	const isNew = new Set<string>();
	const target = new Set<number>();
	const stepLine = new Map<number, number>();
	const cited = new Map<string, Set<number>>();
	for (const r of records) {
		if (r.kind === "C") {
			const p = r.tok.split(":")[0];
			if (r.isNew) isNew.add(p);
			if (r.step > 0) {
				const abs = path.resolve(root, p);
				const seenBy = cited.get(abs) ?? new Set<number>();
				seenBy.add(r.step);
				cited.set(abs, seenBy);
			}
		} else if (r.kind === "B" && r.isNew) {
			isNew.add(r.path.split(":")[0]);
		}
	}

	// One pass in record order: citation failures land among the line failures.
	for (const r of records) {
		if (r.kind === "F") fails.push(r.line === 0 ? `FAIL ${r.msg}` : `FAIL line ${r.line}: ${r.msg}`);
		else if (r.kind === "S") stepLine.set(r.step, r.line);
		else if (r.kind === "U") notes.push(`UNVERIFIED line ${r.line}: ${r.text}`);
		else if (r.kind === "B") {
			const p = r.path.split(":")[0];
			const res = checkCitation(r.path, isNew.has(p), r.line, root);
			if (res.failure) fails.push(`FAIL ${res.failure}`);
			const abs = path.resolve(root, p);
			if (!cited.has(abs)) {
				fails.push(`FAIL line ${r.line}: blast radius row \`${p}\` appears in no Approach step: name it in at least one step`);
			}
		} else {
			const res = checkCitation(r.tok, isNew.has(r.tok.split(":")[0]), r.line, root);
			if (res.failure) fails.push(`FAIL ${res.failure}`);
			if (res.resolved) target.add(r.step);
		}
	}
	for (let s = 1; s <= steps; s++) {
		if (!target.has(s)) {
			fails.push(`FAIL line ${stepLine.get(s)}: step ${s} names no file: name the exact file it edits, in backticks, as a path from the workdir`);
		}
	}
	return { fails, notes, steps };
}
