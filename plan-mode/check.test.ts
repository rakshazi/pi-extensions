import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";

import { checkPlan, startPlan } from "./check.ts";

const template = fs.readFileSync(new URL("./template.md", import.meta.url), "utf8");

function tempRoot(): string {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "plan-check-"));
	fs.writeFileSync(path.join(root, "real.go"), "package real\n\nfunc A() {}\n");
	fs.mkdirSync(path.join(root, "sub"));
	return root;
}

// A passing plan built from the template; each argument replaces one section body.
function plan(root: string, approach: string, verification?: string, security?: string): string {
	const { path: file } = startPlan("demo-slug", path.join(root, "plans"), root, template, "2026-11-19");
	return fs
		.readFileSync(file, "utf8")
		.replace(/^<!-- The request.*$/m, "Add a list flag.")
		.replace(/^<!-- One "### N.*$/m, approach)
		.replace(/^<!-- Per check.*$/m, verification ?? "```\ngo test ./...\n```\n\nExpect: `ok`")
		.replace(/<!-- Replace this comment.*$/m, security ?? "no, no user input");
}

const STEP = "### 1. Edit real\n\nChange `real.go` in place.";

test("golden: the failures of a fresh template", () => {
	const root = tempRoot();
	const { path: file } = startPlan("demo-slug", path.join(root, "plans"), root, template, "2026-11-19");
	const result = checkPlan(fs.readFileSync(file, "utf8"), root);
	assert.deepEqual(result.fails, [
		"FAIL line 7: template comment left in the plan: delete this line",
		"FAIL line 11: template comment left in the plan: delete this line",
		"FAIL line 15: template comment left in the plan: delete this line",
		"FAIL line 24: template comment left in the plan: replace the comment with yes or no and the reason",
		'FAIL section "## Context" is empty: write it',
		'FAIL section "## Approach" is empty: write it',
		'FAIL section "## Verification" is empty: write it',
		'FAIL Approach has no steps: write each change as "### 1. Title"',
		"FAIL Verification has no command: put each command in a fenced code block",
		'FAIL Verification never says what to expect: after each command add a line starting "Expect:" with the output that proves the new behaviour',
	]);
	assert.equal(result.steps, 0);
});

test("startPlan reopens, rejects a bad slug, and writes one file", () => {
	const root = tempRoot();
	const dir = path.join(root, "plans");
	const first = startPlan("demo-slug", dir, root, template, "2026-11-19");
	assert.equal(first.existing, false);
	assert.equal(first.path, path.join(dir, "2026-11-19-demo-slug.md"));
	const second = startPlan("demo-slug", dir, root, template, "2026-11-20");
	assert.deepEqual(second, { path: first.path, existing: true });
	assert.throws(() => startPlan("Demo-slug", dir, root, template, "2026-11-19"), /^Error: bad slug 'Demo-slug'\./);
	assert.deepEqual(fs.readdirSync(dir), ["2026-11-19-demo-slug.md"]);
	const text = fs.readFileSync(first.path, "utf8");
	assert.ok(text.startsWith("# demo-slug\n\nWorkdir: `" + root + "`\n"));
	assert.ok(text.includes(`They implement the plan in ${first.path}.`));
	assert.ok(text.endsWith("None.\n") && !text.endsWith("\n\n"));
});

test("a good plan passes with one step", () => {
	const root = tempRoot();
	assert.deepEqual(checkPlan(plan(root, STEP), root), { fails: [], notes: [], steps: 1 });
});

test("citations: missing repo path, (new), past the end, no file, foreign path", () => {
	const root = tempRoot();
	const missing = checkPlan(plan(root, `${STEP} Also \`sub/gone.go\`.`), root).fails;
	assert.deepEqual(missing, [
		`FAIL line 13: \`sub/gone.go\` does not exist under ${root}: fix the path, or write (new) right after it when this plan creates it`,
	]);
	assert.deepEqual(checkPlan(plan(root, "### 1. Add gone\n\nCreate `sub/gone.go` (new)."), root).fails, []);
	assert.deepEqual(checkPlan(plan(root, `${STEP} See \`real.go:999\`.`), root).fails, [
		"FAIL line 13: `real.go:999` points past the end of the file: read the file and fix the line number",
	]);
	assert.deepEqual(checkPlan(plan(root, `${STEP} See \`real.go:4\`.`), root).fails, []);
	assert.deepEqual(checkPlan(plan(root, "### 1. Vague\n\nTidy up the list code somewhere."), root).fails, [
		"FAIL line 11: step 1 names no file: name the exact file it edits, in backticks, as a path from the workdir",
	]);
	assert.deepEqual(checkPlan(plan(root, `${STEP} Like \`fmt/print.go\`.`), root).fails, []);
});

test("citation failures land in file order, before the end-of-file failures", () => {
	const root = tempRoot();
	const text = plan(root, `${STEP} Also \`sub/gone.go\`.`, "nothing fenced");
	assert.deepEqual(checkPlan(text, root).fails, [
		`FAIL line 13: \`sub/gone.go\` does not exist under ${root}: fix the path, or write (new) right after it when this plan creates it`,
		"FAIL Verification has no command: put each command in a fenced code block",
		'FAIL Verification never says what to expect: after each command add a line starting "Expect:" with the output that proves the new behaviour',
	]);
});

test("notes and line rules", () => {
	const root = tempRoot();
	const unverified = checkPlan(plan(root, `${STEP} The signature is unverified: confirm first.`), root);
	assert.deepEqual(unverified.fails, []);
	assert.deepEqual(unverified.notes, [
		"UNVERIFIED line 13: Change `real.go` in place. The signature is unverified: confirm first.",
	]);
	assert.deepEqual(checkPlan(plan(root, `${STEP} \`unverified\` in ticks.`), root).notes, []);
	assert.deepEqual(checkPlan(plan(root, `${STEP} As discussed, keep it.`), root).fails, [
		"FAIL line 13: this points at the conversation, which the implementer never saw: state the choice and its reason here",
	]);
	assert.deepEqual(checkPlan(plan(root, `${STEP} TODO pick one.`), root).fails, [
		"FAIL line 13: open decision: decide it now and write the decision",
	]);
	assert.deepEqual(checkPlan(plan(root, `${STEP} Keep the \`TODO\` marker.`), root).fails, []);
	assert.deepEqual(checkPlan(`${plan(root, STEP)}\n## Risks\n\nnone\n`, root).fails, [
		'FAIL line 36: section "## Risks" is not allowed: delete the heading and move what the implementer needs into the step it belongs to',
	]);
	assert.deepEqual(checkPlan(plan(root, `${STEP} It handles the webhook.`), root).fails, [
		'FAIL line 30: line 13 mentions "webhook": write yes for security-reviewer',
	]);
	assert.deepEqual(checkPlan(plan(root, `${STEP} It handles the webhook.`, undefined, "yes, webhook"), root).fails, []);
});

test("structure rules", () => {
	const root = tempRoot();
	const headings = plan(root, STEP).replace("## Verification", "## Review\n\nx\n\n## Verification");
	assert.deepEqual(checkPlan(headings, root).fails, [
		"FAIL line 19: sections are out of order: keep Context, Approach, Verification, Review, Assumptions",
		'FAIL line 27: section "## Review" appears twice: merge the two',
	]);
	assert.deepEqual(checkPlan(plan(root, "### 1.Edit real\n\nChange `real.go` in place."), root).fails, [
		'FAIL line 11: step heading must read "### 1. Title"',
	]);
	assert.deepEqual(checkPlan(plan(root, STEP, "~~~\ngo test ./...\n~~~\n\nExpect: `ok`"), root).fails, []);
	const noReview = plan(root, STEP).replace("- `reviewer`: yes.\n", "").replace(/^- `security-reviewer`.*\n/m, "");
	assert.deepEqual(checkPlan(noReview, root).fails, [
		'FAIL Review lost its line "- `reviewer`: yes.": put it back',
		'FAIL Review needs a line "- `security-reviewer`: yes" or "- `security-reviewer`: no", followed by the reason',
	]);
	assert.deepEqual(checkPlan(plan(root, `${STEP} Check auth.`), root).fails, [
		'FAIL line 30: line 13 mentions "auth": write yes for security-reviewer',
	]);
});

test("a line failure after a citation failure keeps file order", () => {
	const root = tempRoot();
	const text = plan(root, `${STEP} Also \`sub/gone.go\`.\n\nThen TODO decide.`, "nothing fenced");
	assert.deepEqual(checkPlan(text, root).fails, [
		`FAIL line 13: \`sub/gone.go\` does not exist under ${root}: fix the path, or write (new) right after it when this plan creates it`,
		"FAIL line 15: open decision: decide it now and write the decision",
		"FAIL Verification has no command: put each command in a fenced code block",
		'FAIL Verification never says what to expect: after each command add a line starting "Expect:" with the output that proves the new behaviour',
	]);
});

test("an unreadable cited file fails as past the end", () => {
	const root = tempRoot();
	fs.chmodSync(path.join(root, "real.go"), 0);
	assert.deepEqual(checkPlan(plan(root, `${STEP} See \`real.go:5\`.`), root).fails, [
		"FAIL line 13: `real.go:5` points past the end of the file: read the file and fix the line number",
	]);
});

test("startPlan copies dollar signs literally", () => {
	const root = path.join(tempRoot(), "a$&b$$c");
	fs.mkdirSync(root);
	const { path: file } = startPlan("demo-slug", path.join(root, "plans"), root, template, "2026-11-19");
	assert.ok(fs.readFileSync(file, "utf8").includes(`Workdir: \`${root}\``));
	assert.ok(fs.readFileSync(file, "utf8").includes(`They implement the plan in ${file}.`));
});
