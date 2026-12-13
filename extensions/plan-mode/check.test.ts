import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";

import { checkPlan, renderReviewers, startPlan } from "./check.ts";

const template = fs.readFileSync(new URL("./template.md", import.meta.url), "utf8");

const REVIEWERS = [
	{ name: "reviewer", description: "Always." },
	{ name: "security-reviewer", description: "Risky work." },
];
const NAMES = ["reviewer", "security-reviewer"];
const ROW = "| Modify | `real.go` | edits |";

function tempRoot(): string {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "plan-check-"));
	fs.writeFileSync(path.join(root, "real.go"), "package real\n\nfunc A() {}\n");
	fs.mkdirSync(path.join(root, "sub"));
	return root;
}

// A passing plan built from the template; each argument replaces one section body.
function plan(
	root: string,
	approach: string,
	verification?: string,
	security?: string,
	reviewers = REVIEWERS,
	blastRows: string[] = [ROW],
): string {
	const { path: file } = startPlan("demo-slug", path.join(root, "plans"), root, template, "2026-11-19", reviewers);
	return fs
		.readFileSync(file, "utf8")
		.replace(/^<!-- Three lines.*$/m, "Add a list flag.")
		.replace(/^<!-- What you read.*$/m, "Read `real.go:1`.")
		.replace(/^<!-- One row per file.*$/m, "")
		.replace(/^\|---\|---\|---\|$/m, `|---|---|---|\n${blastRows.join("\n")}`)
		.replace(/^<!-- One "### N.*$/m, approach)
		.replace(/^<!-- Per check.*$/m, verification ?? "```\ngo test ./...\n```\n\nExpect: `ok`")
		.replace(/^- `reviewer`: .*$/m, "- `reviewer`: yes.")
		.replace(/^- `security-reviewer`: .*$/m, `- \`security-reviewer\`: ${security ?? "no, no user input"}`);
}

const STEP = "### 1. [Modify] Edit real\n\nChange `real.go` in place.";

test("golden: the failures of a fresh template", () => {
	const root = tempRoot();
	const { path: file } = startPlan("demo-slug", path.join(root, "plans"), root, template, "2026-11-19", REVIEWERS);
	const result = checkPlan(fs.readFileSync(file, "utf8"), root, NAMES);
	assert.deepEqual(result.fails, [
		"FAIL line 7: template comment left in the plan: delete this line",
		"FAIL line 11: template comment left in the plan: delete this line",
		"FAIL line 15: template comment left in the plan: delete this line",
		"FAIL line 22: template comment left in the plan: delete this line",
		"FAIL line 26: template comment left in the plan: delete this line",
		'FAIL line 34: the "reviewer" line must read "- `reviewer`: yes" or "- `reviewer`: no, reason"',
		'FAIL line 35: the "security-reviewer" line must read "- `security-reviewer`: yes" or "- `security-reviewer`: no, reason"',
		'FAIL section "## Context" is empty: write it',
		'FAIL section "## Verified facts" is empty: write it',
		'FAIL section "## Approach" is empty: write it',
		'FAIL section "## Verification" is empty: write it',
		"FAIL Blast radius has no rows: add one row per file the plan touches",
		'FAIL Approach has no steps: write each change as "### 1. [Modify] Title"',
		"FAIL Verification has no command: put each command in a fenced code block",
		'FAIL Verification never says what to expect: after each command add a line starting "Expect:" with the output that proves the new behaviour',
	]);
	assert.equal(result.steps, 0);
});

test("startPlan reopens, rejects a bad slug, and writes one file", () => {
	const root = tempRoot();
	const dir = path.join(root, "plans");
	const first = startPlan("demo-slug", dir, root, template, "2026-11-19", REVIEWERS);
	assert.equal(first.existing, false);
	assert.equal(first.path, path.join(dir, "2026-11-19-demo-slug.md"));
	const second = startPlan("demo-slug", dir, root, template, "2026-11-20", REVIEWERS);
	assert.deepEqual(second, { path: first.path, existing: true });
	assert.throws(() => startPlan("Demo-slug", dir, root, template, "2026-11-19", REVIEWERS), /^Error: bad slug 'Demo-slug'\./);
	assert.deepEqual(fs.readdirSync(dir), ["2026-11-19-demo-slug.md"]);
	const text = fs.readFileSync(first.path, "utf8");
	assert.ok(text.startsWith("# demo-slug\n\nWorkdir: `" + root + "`\n"));
	assert.ok(text.includes(`They implement the plan in ${first.path}.`));
	assert.ok(text.endsWith("None.\n") && !text.endsWith("\n\n"));
});

test("a good plan passes with one step", () => {
	const root = tempRoot();
	assert.deepEqual(checkPlan(plan(root, STEP), root, NAMES), { fails: [], notes: [], steps: 1 });
});

test("a Verify step names its files in the heading", () => {
	const root = tempRoot();
	const verify = "### 1. [Verify] Check `real.go`\n\nRun `go test ./...`.";
	assert.deepEqual(checkPlan(plan(root, verify), root, NAMES).fails, []);
});

test("Test and Docs step tags pass", () => {
	const root = tempRoot();
	const testStep = "### 1. [Test] Check real\n\nUpdate `real.go`.";
	assert.deepEqual(checkPlan(plan(root, testStep), root, NAMES).fails, []);
	const docsStep = "### 1. [Docs] Document real\n\nUpdate `real.go`.";
	assert.deepEqual(checkPlan(plan(root, docsStep), root, NAMES).fails, []);
});

test("citations: missing repo path, (new), past the end, no file, foreign path", () => {
	const root = tempRoot();
	const missing = checkPlan(plan(root, `${STEP} Also \`sub/gone.go\`.`), root, NAMES).fails;
	assert.deepEqual(missing, [
		`FAIL line 25: \`sub/gone.go\` does not exist under ${root}: fix the path, or write (new) right after it when this plan creates it`,
	]);
	const created = "### 1. [Add] Add gone\n\nCreate `sub/gone.go` (new).";
	assert.deepEqual(checkPlan(plan(root, created, undefined, undefined, REVIEWERS, ["| Add | `sub/gone.go` (new) | created |"]), root, NAMES).fails, []);
	assert.deepEqual(checkPlan(plan(root, `${STEP} See \`real.go:999\`.`), root, NAMES).fails, [
		"FAIL line 25: `real.go:999` points past the end of the file: read the file and fix the line number",
	]);
	assert.deepEqual(checkPlan(plan(root, `${STEP} See \`real.go:4\`.`), root, NAMES).fails, []);
	assert.deepEqual(checkPlan(plan(root, "### 1. [Modify] Vague\n\nTidy up the list code somewhere.", undefined, undefined, REVIEWERS, []), root, NAMES).fails, [
		"FAIL Blast radius has no rows: add one row per file the plan touches",
		"FAIL line 23: step 1 names no file: name the exact file it edits, in backticks, as a path from the workdir",
	]);
	assert.deepEqual(checkPlan(plan(root, `${STEP} Like \`fmt/print.go\`.`), root, NAMES).fails, []);
});

test("blast radius rows and coverage", () => {
	const root = tempRoot();
	fs.writeFileSync(path.join(root, "other.go"), "package other\n");
	assert.deepEqual(
		checkPlan(plan(root, STEP, undefined, undefined, REVIEWERS, ["| Rename | `real.go` | edits |"]), root, NAMES).fails,
		['FAIL line 19: blast radius action "Rename" is not one of Add, Modify, Delete, Test, Docs, Regen: fix the Action cell'],
	);
	assert.deepEqual(
		checkPlan(plan(root, STEP, undefined, undefined, REVIEWERS, ["| Modify | `sub/absent.go` | edits |"]), root, NAMES).fails,
		[
			`FAIL line 19: \`sub/absent.go\` does not exist under ${root}: fix the path, or write (new) right after it when this plan creates it`,
			"FAIL line 19: blast radius row `sub/absent.go` appears in no Approach step: name it in at least one step",
		],
	);
	assert.deepEqual(
		checkPlan(plan(root, STEP, undefined, undefined, REVIEWERS, [ROW, "| Modify | real.go | edits |"]), root, NAMES).fails,
		['FAIL line 20: Blast radius row must read "| Action | path | notes |" with the path in backticks: fix the row'],
	);
	assert.deepEqual(
		checkPlan(plan(root, STEP, undefined, undefined, REVIEWERS, [ROW, "| Docs | `other.go` | docs |"]), root, NAMES).fails,
		["FAIL line 20: blast radius row `other.go` appears in no Approach step: name it in at least one step"],
	);
	const two = "### 1. [Modify] Edit real\n\nChange `real.go`.\n\n### 2. [Modify] Edit real again\n\nChange `real.go` again.";
	assert.deepEqual(checkPlan(plan(root, two), root, NAMES).fails, []);
	const dotted = "### 1. [Modify] Edit real\n\nChange `./real.go` in place.";
	assert.deepEqual(checkPlan(plan(root, dotted), root, NAMES).fails, []);
});

test("step tags in step headings", () => {
	const root = tempRoot();
	assert.deepEqual(checkPlan(plan(root, "### 1. Edit real\n\nChange `real.go` in place."), root, NAMES).fails, [
		'FAIL line 23: step heading must read "### <n>. [Modify] Title" with Add, Modify, Delete, Test, Docs, Regen, Verify or Commit',
	]);
});

test("citation failures land in file order, before the end-of-file failures", () => {
	const root = tempRoot();
	const text = plan(root, `${STEP} Also \`sub/gone.go\`.`, "nothing fenced");
	assert.deepEqual(checkPlan(text, root, NAMES).fails, [
		`FAIL line 25: \`sub/gone.go\` does not exist under ${root}: fix the path, or write (new) right after it when this plan creates it`,
		"FAIL Verification has no command: put each command in a fenced code block",
		'FAIL Verification never says what to expect: after each command add a line starting "Expect:" with the output that proves the new behaviour',
	]);
});

test("notes and line rules", () => {
	const root = tempRoot();
	const unverified = checkPlan(plan(root, `${STEP} The signature is unverified: confirm first.`), root, NAMES);
	assert.deepEqual(unverified.fails, []);
	assert.deepEqual(unverified.notes, [
		"UNVERIFIED line 25: Change `real.go` in place. The signature is unverified: confirm first.",
	]);
	assert.deepEqual(checkPlan(plan(root, `${STEP} \`unverified\` in ticks.`), root, NAMES).notes, []);
	assert.deepEqual(checkPlan(plan(root, `${STEP} As discussed, keep it.`), root, NAMES).fails, [
		"FAIL line 25: this points at the conversation, which the implementer never saw: state the choice and its reason here",
	]);
	assert.deepEqual(checkPlan(plan(root, `${STEP} TODO pick one.`), root, NAMES).fails, [
		"FAIL line 25: open decision: decide it now and write the decision",
	]);
	assert.deepEqual(checkPlan(plan(root, `${STEP} Keep the \`TODO\` marker.`), root, NAMES).fails, []);
	assert.deepEqual(checkPlan(`${plan(root, STEP)}\n## Risks\n\nnone\n`, root, NAMES).fails, [
		'FAIL line 48: section "## Risks" is not allowed: delete the heading and move what the implementer needs into the step it belongs to',
	]);
	assert.deepEqual(checkPlan(plan(root, `${STEP} It handles the webhook.`), root, NAMES).fails, [
		'FAIL line 42: line 25 mentions "webhook": write yes for security-reviewer',
	]);
	assert.deepEqual(checkPlan(plan(root, `${STEP} It handles the webhook.`, undefined, "yes, webhook"), root, NAMES).fails, []);
});

test("the user's quoted words under Context are no plan prose", () => {
	const root = tempRoot();
	const quoted = plan(root, STEP).replace("Add a list flag.", "> as discussed, TODO <!-- later -->\n\nAdd a list flag.");
	assert.deepEqual(checkPlan(quoted, root, NAMES).fails, []);
	const only = plan(root, STEP).replace("Add a list flag.", "Request, in the user's words:\n\n> add a list flag");
	assert.deepEqual(checkPlan(only, root, NAMES).fails, ['FAIL section "## Context" is empty: write it']);
});

test("an intake decision left unmarked fails", () => {
	const root = tempRoot();
	const marked = plan(root, STEP).replace(/None\.\n$/, "- KEPT: exact match\n- UNMARKED: no docs change\n");
	assert.deepEqual(checkPlan(marked, root, NAMES).fails, [
		"FAIL line 47: this decision was shown to the user before planning: replace UNMARKED with KEPT when the plan follows it, or with CHANGED and add the reason at the end of the line",
	]);
});

test("review lines for configured reviewers", () => {
	const root = tempRoot();
	const missing = plan(root, STEP).replace("- `reviewer`: yes.\n", "");
	assert.deepEqual(checkPlan(missing, root, NAMES).fails, [
		'FAIL Review has no line for "reviewer": add "- `reviewer`: yes" or "- `reviewer`: no, reason"',
	]);
	assert.deepEqual(checkPlan(plan(root, STEP, undefined, "no"), root, NAMES).fails, [
		'FAIL line 42: the "security-reviewer" line must read "- `security-reviewer`: yes" or "- `security-reviewer`: no, reason"',
	]);
	const twice = plan(root, STEP).replace("- `reviewer`: yes.\n", "- `reviewer`: yes.\n- `reviewer`: yes.\n");
	assert.deepEqual(checkPlan(twice, root, NAMES).fails, ['FAIL line 42: the "reviewer" line appears twice: keep one']);
	const noCodeReview = plan(root, STEP).replace("- `reviewer`: yes.\n", "- `reviewer`: no, docs only\n");
	assert.deepEqual(checkPlan(noCodeReview, root, NAMES).fails, [
		'FAIL line 41: the "reviewer" line is no, but the plan changes code: answer yes',
	]);
	const other = plan(root, STEP).replace("- `reviewer`: yes.\n", "- `reviewer`: yes.\n- `ui-reviewer`: whatever\n");
	assert.deepEqual(checkPlan(other, root, NAMES).fails, []);
	assert.deepEqual(checkPlan(plan(root, `${STEP} Check auth.`, undefined, "no, auth is internal"), root, NAMES).fails, [
		'FAIL line 42: line 25 mentions "auth": write yes for security-reviewer',
	]);
});

test("renderReviewers writes one comment line per entry", () => {
	assert.equal(
		renderReviewers([{ name: "ui-reviewer", description: "Add when the plan touches UI." }]),
		"- `ui-reviewer`: replace this answer with yes, or no and the reason. Add when the plan touches UI.",
	);
	assert.equal(renderReviewers([]), "No implementation reviewers are configured in `plan.imp_reviewers`.");
});

test("structure rules", () => {
	const root = tempRoot();
	const headings = plan(root, STEP).replace("## Verification", "## Review\n\nx\n\n## Verification");
	assert.deepEqual(checkPlan(headings, root, NAMES).fails, [
		"FAIL line 31: sections are out of order: keep Context, Verified facts, Blast radius, Approach, Verification, Review, Assumptions",
		'FAIL line 39: section "## Review" appears twice: merge the two',
	]);
	assert.deepEqual(checkPlan(plan(root, "### 1.Edit real\n\nChange `real.go` in place."), root, NAMES).fails, [
		'FAIL line 23: step heading must read "### <n>. [Modify] Title" with Add, Modify, Delete, Test, Docs, Regen, Verify or Commit',
	]);
	assert.deepEqual(checkPlan(plan(root, STEP, "~~~\ngo test ./...\n~~~\n\nExpect: `ok`"), root, NAMES).fails, []);
	const noReview = plan(root, STEP).replace("- `reviewer`: yes.\n", "").replace(/^- `security-reviewer`.*\n/m, "");
	assert.deepEqual(checkPlan(noReview, root, NAMES).fails, [
		'FAIL Review has no line for "reviewer": add "- `reviewer`: yes" or "- `reviewer`: no, reason"',
		'FAIL Review has no line for "security-reviewer": add "- `security-reviewer`: yes" or "- `security-reviewer`: no, reason"',
	]);
	assert.deepEqual(checkPlan(plan(root, `${STEP} Check auth.`), root, NAMES).fails, [
		'FAIL line 42: line 25 mentions "auth": write yes for security-reviewer',
	]);
});

test("a line failure after a citation failure keeps file order", () => {
	const root = tempRoot();
	const text = plan(root, `${STEP} Also \`sub/gone.go\`.\n\nThen TODO decide.`, "nothing fenced");
	assert.deepEqual(checkPlan(text, root, NAMES).fails, [
		`FAIL line 25: \`sub/gone.go\` does not exist under ${root}: fix the path, or write (new) right after it when this plan creates it`,
		"FAIL line 27: open decision: decide it now and write the decision",
		"FAIL Verification has no command: put each command in a fenced code block",
		'FAIL Verification never says what to expect: after each command add a line starting "Expect:" with the output that proves the new behaviour',
	]);
});

test("an unreadable cited file fails as past the end", () => {
	const root = tempRoot();
	fs.chmodSync(path.join(root, "real.go"), 0);
	assert.deepEqual(checkPlan(plan(root, `${STEP} See \`real.go:5\`.`), root, NAMES).fails, [
		"FAIL line 25: `real.go:5` points past the end of the file: read the file and fix the line number",
	]);
});

test("startPlan copies dollar signs literally", () => {
	const root = path.join(tempRoot(), "a$&b$$c");
	fs.mkdirSync(root);
	const { path: file } = startPlan("demo-slug", path.join(root, "plans"), root, template, "2026-11-19", REVIEWERS);
	assert.ok(fs.readFileSync(file, "utf8").includes(`Workdir: \`${root}\``));
	assert.ok(fs.readFileSync(file, "utf8").includes(`They implement the plan in ${file}.`));
});
