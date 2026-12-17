import { test } from "node:test";
import assert from "node:assert/strict";
import { analyzePrompt, classifyBash, outcome } from "../core/classify.ts";

test("classifyBash tags positives and ignores near-misses", () => {
	const cases: Array<[string, string[]]> = [
		["go test ./...", ["test"]],
		["npm test", ["test"]],
		["cat test.txt", []],
		["golangci-lint run ./...", ["lint"]],
		["npx tsc -p . --noEmit", ["lint"]],
		["echo lint", []],
		["go build ./...", ["build"]],
		["just build", ["build"]],
		["echo build", []],
		["git commit -m x", ["commit"]],
		["git -C repo commit --amend", ["commit"]],
		["echo commit", []],
		["git push origin main", ["push"]],
		["git push", ["push"]],
		["echo push && git status", []],
		["gh pr create --fill", ["pr"]],
		["glab mr create", ["pr"]],
		["gh pr view", []],
		["rg foo | head", ["search"]],
		["cd x && grep -rn foo .", ["search"]],
		["echo grep", []],
	];
	for (const [cmd, want] of cases) assert.deepEqual([...classifyBash(cmd)].sort(), want, cmd);
});

test("analyzePrompt caps boundaries", () => {
	assert.equal(analyzePrompt("A".repeat(19)).caps, false);
	assert.equal(analyzePrompt("A".repeat(20)).caps, true);
	assert.equal(analyzePrompt("A".repeat(79) + "a".repeat(21)).caps, false);
	assert.equal(analyzePrompt("A".repeat(80) + "a".repeat(20)).caps, true);
});

test("analyzePrompt style flags", () => {
	const p = analyzePrompt("just fix it please, what the fuck?");
	assert.deepEqual(
		{ polite: p.polite, question: p.question, swear: p.swear, lead: p.lead, slash: p.slash, words: p.words },
		{ polite: true, question: true, swear: true, lead: true, slash: false, words: 7 },
	);
	assert.equal(analyzePrompt("fix.").words, 1);
});

test("analyzePrompt slash input has every style flag false", () => {
	const p = analyzePrompt("  /JUST PLEASE FIX THIS DAMN THING NOW?");
	assert.equal(p.slash, true);
	for (const k of ["polite", "caps", "question", "swear", "lead"] as const) assert.equal(p[k], false, k);
});

test("outcome reads output over the misleading pipe exit", () => {
	assert.equal(outcome("test", "go test ./... 2>&1 | tail -40", "--- FAIL: TestX\nFAIL\n", false), "fail");
	assert.equal(outcome("test", "node --test 2>&1 | tail -30", "ℹ tests 4\nℹ fail 0\n", true), "pass");
	assert.equal(outcome("test", 'node --test 2>&1 | grep -E "✖|not ok"', "", true), undefined);
	assert.equal(outcome("test", 'node --test 2>&1 | grep -E "✖|not ok"', "✖ adds numbers\n", false), "fail");
	assert.equal(outcome("test", "cd x && go test ./...", "", true), "fail");
	assert.equal(outcome("test", "cd x && go test ./...", "", false), "pass");
	assert.equal(outcome("lint", "make lint | tail", "ok", false), undefined);
	assert.equal(outcome("build", "go build ./...", "", true), "fail");
	assert.equal(outcome("build", "go build ./...", "", false), "pass");
	assert.equal(outcome("test", "pytest; echo done", "3 passed in 0.1s", true), "pass");
	assert.equal(outcome("test", "cargo test || true", "test result: FAILED", false), "fail");
	assert.equal(outcome("test", "go test ./... | tail", "ok  \tex/a\t0.1s\n--- FAIL: TestX\nFAIL\tex/b\t0.2s\n", false), "fail");
});

test("outcome lint and build ignore test summary patterns", () => {
	assert.equal(outcome("lint", "eslint . | tee x", "1 failed", false), undefined);
});
