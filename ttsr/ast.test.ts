import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, test } from "node:test";

import { loadAstMatch } from "./ast.ts";
import { makeHarness, writeEvent } from "./harness.ts";
import { MAX_AST_PARTS, MAX_SCAN_CHARS, matchingRules, parseRule, payloadOf } from "./rules.ts";

// a missing engine has to fail this suite loudly: every case below asserts a positive match
const astMatch = await loadAstMatch();
assert.ok(astMatch, "ast-grep did not load: run npm install --ignore-scripts in this directory");

const SPLIT_N = "strings.SplitN($S, $SEP, 2)";

const STRINGS_CUT_FIXTURE = `---
description: "Flag strings.SplitN with a limit of 2"
scope: "tool:edit(*.go), tool:write(*.go)"
interruptMode: never
astCondition:
  - "strings.SplitN($S, $SEP, 2)"
---
`;

function rule(...front: string[]): string {
	return ["---", ...front, "---", ""].join("\n");
}

const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
let tempAgentDir = "";

after(() => {
	if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
	else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
	if (tempAgentDir) fs.rmSync(tempAgentDir, { recursive: true, force: true });
});

test("a Go pattern matches a bare statement fragment", () => {
	assert.equal(astMatch("a.go", 'parts := strings.SplitN(s, ":", 2)\n', [SPLIT_N]), true);
	assert.equal(astMatch("a.go", 'parts := strings.SplitN(s, ":", 3)\n', [SPLIT_N]), false);
	assert.equal(astMatch("pkg/deep/a.go", 'return strings.SplitN(s, ",", 2)\n}\n', [SPLIT_N]), true);
});

test("the language comes from the file extension", () => {
	const line = 'parts := strings.SplitN(s, ":", 2)\n';
	assert.equal(astMatch("a.rs", line, [SPLIT_N]), false);
	assert.equal(astMatch("Makefile", line, [SPLIT_N]), false);
	assert.equal(astMatch("A.GO", line, [SPLIT_N]), true);
});

test("the inline-cast patterns match on TypeScript", () => {
	assert.equal(astMatch("a.ts", "const n = (v as { name: string }).name;\n", ["($X as { $$$BODY }).$PROP"]), true);
	assert.equal(astMatch("a.ts", "const n = (v as { name: string })?.name;\n", ["($X as { $$$BODY })?.$PROP"]), true);
	assert.equal(astMatch("a.ts", "const n = (v as { name: string })[key];\n", ["($X as { $$$BODY })[$IDX]"]), true);
	assert.equal(astMatch("a.ts", "const n = v.name;\n", ["($X as { $$$BODY }).$PROP"]), false);
});

test("a repeated metavariable has to bind the same node", () => {
	const guard = ["if ($X) clearTimeout($X)"];
	assert.equal(astMatch("a.ts", "if (timer) clearTimeout(timer);\n", guard), true);
	assert.equal(astMatch("a.ts", "clearTimeout(timer);\n", guard), false);
	assert.equal(astMatch("a.ts", "if (ready) clearTimeout(timer);\n", guard), false);
	assert.equal(astMatch("a.tsx", "if (timer) clearTimeout(timer);\n", guard), true);
	assert.equal(astMatch("a.mjs", "if (timer) clearTimeout(timer);\n", guard), true);
});

test("any pattern in the list is enough, and a malformed one is just a miss", () => {
	assert.equal(astMatch("a.go", "x := 1\n", ["for {{{", "$A := 1"]), true);
	assert.equal(astMatch("a.go", "x := 1\n", ["for {{{"]), false);
});

test("an AST-only rule loads, and one without a description is named after its file", () => {
	const loaded = parseRule("cut.md", STRINGS_CUT_FIXTURE);
	assert.deepEqual(loaded?.astConditions, [SPLIT_N]);
	assert.deepEqual(loaded?.conditions, []);

	const problems: string[] = [];
	const nameless = parseRule("nameless.md", rule("astCondition:", "  - 'x'"), problems);
	assert.equal(nameless?.description, "nameless");
	assert.deepEqual(problems, []);
});

test("regex and AST conditions are OR-ed, and a missing engine silences only the AST half", () => {
	const both = parseRule(
		"both.md",
		rule('description: "both"', String.raw`condition: 'strings\.Split\('`, "astCondition:", `  - "${SPLIT_N}"`),
	);
	const astOnly = parseRule("cut.md", STRINGS_CUT_FIXTURE);
	assert.ok(both && astOnly);
	const hitsAst = 'p := strings.SplitN(s, ":", 2)';
	const hitsRegex = 'p := strings.Split(s, ":")';

	assert.equal(matchingRules([both], "write", "a.go", hitsAst, astMatch).length, 1);
	assert.equal(matchingRules([both], "write", "a.go", hitsRegex, astMatch).length, 1);
	assert.equal(matchingRules([both], "write", "a.go", "p := 1", astMatch).length, 0);

	assert.deepEqual(matchingRules([both, astOnly], "write", "a.go", hitsAst, null), []);
	assert.deepEqual(matchingRules([both, astOnly], "write", "a.go", hitsRegex, null), [both]);
	assert.deepEqual(matchingRules([both, astOnly], "write", "a.go", hitsAst), []);
});

test("each edit is parsed alone, so two edits never fuse into one statement", async () => {
	const guard = parseRule("guard.md", rule('description: "guard"', "astCondition:", '  - "if ($X) clearTimeout($X)"'));
	assert.ok(guard);
	const halves = ["if (timer)", "clearTimeout(timer);"];
	assert.equal(astMatch("a.ts", halves.join("\n"), guard.astConditions), true, "the glued text does parse as one statement");
	assert.equal(matchingRules([guard], "edit", "a.ts", halves.join("\n"), astMatch, halves).length, 0);
	assert.equal(matchingRules([guard], "edit", "a.ts", "x", astMatch, ["x", "if (t) clearTimeout(t);"]).length, 1);

	const edits = halves.map((newText) => ({ oldText: "old", newText }));
	const payload = payloadOf("edit", { path: "a.ts", edits });
	assert.deepEqual(payload?.parts, halves);
	assert.deepEqual(payloadOf("write", { path: "a.ts", content: "whole file" })?.parts, ["whole file"]);
});

test("AST scanning stops at the character budget and at the part limit", () => {
	const astOnly = parseRule("cut.md", STRINGS_CUT_FIXTURE);
	assert.ok(astOnly);
	const needle = 'p := strings.SplitN(s, ":", 2)';
	const hits = (parts: string[]) => matchingRules([astOnly], "edit", "a.go", "", astMatch, parts).length;

	assert.equal(hits(["x := 1", needle]), 1);
	assert.equal(hits(["x\n".repeat(MAX_SCAN_CHARS / 2), needle]), 0, "the first part used the whole budget");
	assert.equal(hits(["x\n".repeat(MAX_SCAN_CHARS / 2 - 20), needle]), 1, "40 characters of budget are left");
	assert.equal(hits(["x\n".repeat(MAX_SCAN_CHARS / 2 - 5), needle]), 0, "the needle is cut mid-call");

	const filler = Array.from({ length: MAX_AST_PARTS }, () => "x := 1");
	assert.equal(hits([...filler.slice(1), needle]), 1, "the last allowed part");
	assert.equal(hits([...filler, needle]), 0, "one part past the limit");
});

test("without node_modules the extension warns once and regex rules keep working", () => {
	const copy = fs.mkdtempSync(path.join(os.tmpdir(), "ttsr-bare-"));
	const here = import.meta.dirname;
	for (const name of fs.readdirSync(here)) {
		const isSource = name.endsWith(".ts") && !name.endsWith(".test.ts");
		if (isSource || name === "package.json") fs.copyFileSync(path.join(here, name), path.join(copy, name));
	}
	fs.mkdirSync(path.join(copy, "agent", "rules"), { recursive: true });
	fs.writeFileSync(path.join(copy, "agent", "rules", "split-n.md"), STRINGS_CUT_FIXTURE);
	fs.writeFileSync(
		path.join(copy, "agent", "rules", "no-fatal.md"),
		rule('description: "No log.Fatal"', String.raw`condition: 'log\.Fatal'`),
	);
	fs.writeFileSync(
		path.join(copy, "probe.ts"),
		[
			'import { makeHarness, writeEvent } from "./harness.ts";',
			"const harness = makeHarness();",
			'await harness.fire("session_start", { type: "session_start", reason: "startup" });',
			`const ast = await harness.fire("tool_result", writeEvent("/tmp/x/a.go", 'p := strings.SplitN(s, ":", 2)'));`,
			'const regex = await harness.fire("tool_result", writeEvent("/tmp/x/b.go", "log.Fatal(1)"));',
			"console.log(JSON.stringify({ warnings: harness.warnings, ast: ast !== undefined, regex: regex !== undefined }));",
		].join("\n"),
	);

	let stdout: string;
	try {
		// stderr is piped so a crashing probe puts its own error into the thrown message
		stdout = execFileSync(process.execPath, ["probe.ts"], {
			cwd: copy,
			env: { ...process.env, PI_CODING_AGENT_DIR: path.join(copy, "agent") },
			encoding: "utf8",
			stdio: ["ignore", "pipe", "pipe"],
		});
	} finally {
		fs.rmSync(copy, { recursive: true, force: true });
	}

	assert.deepEqual(JSON.parse(stdout.trim().split("\n").at(-1) ?? ""), {
		warnings: [
			"ttsr: ast-grep is not installed, 1 astCondition rules are off. Run npm install --ignore-scripts in ~/.pi/agent/extensions/ttsr",
		],
		ast: false,
		regex: true,
	});
});

test("scope still gates an AST rule", () => {
	const astOnly = parseRule("cut.md", STRINGS_CUT_FIXTURE);
	assert.ok(astOnly);
	assert.equal(matchingRules([astOnly], "write", "notes.md", 'strings.SplitN(s, ":", 2)', astMatch).length, 0);
	assert.equal(matchingRules([astOnly], "bash", "a.go", 'strings.SplitN(s, ":", 2)', astMatch).length, 0);
});

test("the hook attaches a note for an AST-only rule", async () => {
	tempAgentDir = fs.mkdtempSync(path.join(os.tmpdir(), "ttsr-ast-"));
	fs.mkdirSync(path.join(tempAgentDir, "rules"));
	fs.writeFileSync(path.join(tempAgentDir, "rules", "split-n.md"), STRINGS_CUT_FIXTURE);
	process.env.PI_CODING_AGENT_DIR = tempAgentDir;

	const harness = makeHarness();
	await harness.fire("session_start", { type: "session_start", reason: "startup" });
	assert.deepEqual(harness.warnings, []);

	const quiet = await harness.fire("tool_result", writeEvent("/tmp/x/a.go", 'parts := strings.Split(s, ":")\n'));
	assert.equal(quiet, undefined);
	const hit = await harness.fire("tool_result", writeEvent("/tmp/x/a.go", 'parts := strings.SplitN(s, ":", 2)\n'));
	assert.match(hit.content[1].text, /- split-n\.md: Flag strings\.SplitN/);
});
