import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, test } from "node:test";

import { editEvent, makeHarness, writeEvent } from "./harness.ts";
import { compilePathGlob } from "./glob.ts";
import { REPEAT_GAP_TURNS } from "./index.ts";
import {
	MAX_SCAN_CHARS,
	compileCondition,
	loadRules,
	matchingRules,
	parseRule,
	payloadOf,
	renderReminder,
} from "./rules.ts";

const FATAL_FIXTURE = `---
description: "No log.Fatal outside main: return the error instead"
scope: "tool:edit(*.go), tool:write(*.go)"
interruptMode: never
condition:
  - 'log\\.Fatal|os\\.Exit\\('
---

os.Exit skips every deferred call and kills the process mid-flight.
`;

const SWAGGER_FIXTURE = `---
description: "Generated API docs: never hand-edit"
scope: "tool:edit(docs/swagger*), tool:write(docs/swagger*), tool:edit(docs.go), tool:write(docs.go)"
condition:
  - '.*'
---
`;

const PANIC_FIXTURE = `---
description: "No panic in request paths: return an error"
scope: "tool:edit(*.go), tool:write(*.go)"
condition:
  - '\\bpanic\\('
---
`;

const ONE_LINE_SINGLE_FIXTURE = String.raw`---
description: "no await import()"
scope: "tool:edit(*.ts), tool:write(*.ts)"
condition: 'await import\('
---

Use static imports; the module is known at author time.
`;

const harness = makeHarness();
const { fire } = harness;

async function resetSession(): Promise<void> {
	harness.branch.length = 0;
	await fire("session_start", { type: "session_start", reason: "reload" });
}

const ONE_LINE_FLOW_FIXTURE = String.raw`---
description: "flow condition"
scope: "tool:write(*.ts)"
condition: ['\\bNEVERMATCH\\(', 'await import\(']
---
`;

// Module scope, so a hook test run alone never loads the live rules directory.
const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
const tempAgentDir = fs.mkdtempSync(path.join(os.tmpdir(), "ttsr-"));
fs.mkdirSync(path.join(tempAgentDir, "rules"));
fs.writeFileSync(path.join(tempAgentDir, "rules", "no-fatal.md"), FATAL_FIXTURE);
fs.writeFileSync(path.join(tempAgentDir, "rules", "no-panic.md"), PANIC_FIXTURE);
fs.writeFileSync(path.join(tempAgentDir, "rules", "ts-no-dynamic-import.md"), ONE_LINE_SINGLE_FIXTURE);
fs.writeFileSync(path.join(tempAgentDir, "rules", "ts-one-line-flow.md"), ONE_LINE_FLOW_FIXTURE);
process.env.PI_CODING_AGENT_DIR = tempAgentDir;

after(() => {
	if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
	else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
	fs.rmSync(tempAgentDir, { recursive: true, force: true });
});

test("parseRule reads description, scope and condition", () => {
	const rule = parseRule("no-fatal.md", FATAL_FIXTURE);
	assert.ok(rule);
	assert.equal(rule.file, "no-fatal.md");
	assert.equal(rule.description, "No log.Fatal outside main: return the error instead");
	assert.equal(rule.conditions.length, 1);
	assert.ok(rule.conditions[0].test('log.Fatal("x")'));
	assert.equal(rule.globs.length, 0);
	assert.deepEqual(
		rule.scopes.map((scope) => scope.tool),
		["edit", "write"],
	);
	for (const scope of rule.scopes) assert.ok(scope.glob?.test("pkg/x.go"));
});

test("a condition may be one scalar line, quoted or bare", () => {
	const single = parseRule("a.md", ONE_LINE_SINGLE_FIXTURE);
	assert.ok(single);
	assert.equal(single.conditions.length, 1);
	assert.ok(single.conditions[0].test("await import('./x')"));

	const double = parseRule("b.md", String.raw`---
description: double
condition: "\\bpanic\\("
---
`);
	assert.ok(double);
	assert.equal(double.conditions.length, 1);
	assert.ok(double.conditions[0].test("panic(x)"));

	const bare = parseRule("c.md", String.raw`---
description: bare
condition: ReturnType<
---
`);
	assert.ok(bare);
	assert.ok(bare.conditions[0].test("ReturnType<typeof f>"));
});

test("a condition may be a one-line sequence", () => {
	const two = parseRule("two.md", String.raw`---
description: flow
condition: ["\\bpanic\\(", 'os\.Exit\(']
---
`);
	assert.ok(two);
	assert.equal(two.conditions.length, 2);
	assert.deepEqual(
		two.conditions.map((condition) => condition.source),
		[String.raw`\bpanic\(`, String.raw`os\.Exit\(`],
	);
	assert.ok(two.conditions[0].test("panic(x)"));
	assert.ok(two.conditions[1].test("os.Exit(1)"));
	assert.equal(matchingRules([two], "write", "a.ts", "return nil").length, 0);

	const one = parseRule("one.md", String.raw`---
description: flow one
condition: ['NEEDLE']
---
`);
	assert.ok(one);
	assert.equal(one.conditions.length, 1);
	assert.ok(one.conditions[0].test("a NEEDLE b"));

	const commas = parseRule("commas.md", String.raw`---
description: commas
condition: ['a{1,3}', "b,c"]
---
`);
	assert.ok(commas);
	assert.deepEqual(
		commas.conditions.map((condition) => condition.source),
		["a{1,3}", "b,c"],
	);

	const empty = parseRule("empty.md", String.raw`---
description: empty
condition: []
---
`);
	assert.equal(empty, null);
});

test("a pattern listed twice is kept once", () => {
	const rule = parseRule(
		"twice.md",
		['---', 'description: "twice"', "condition:", "  - 'NEEDLE'", '  - "NEEDLE"', "  - 'OTHER'"].concat(['---', '']).join("\n"),
	);
	assert.ok(rule);
	assert.deepEqual(
		rule.conditions.map((condition) => condition.source),
		["NEEDLE", "OTHER"],
	);
});

test("frontmatter comments are dropped and quoted hashes survive", () => {
	const rule = parseRule(
		"comments.md",
		[
			'---',
			'# a leading comment',
			'description: "commented" # trailing',
			'condition:',
			'  # why this pattern',
			"  - 'NEEDLE' # trailing",
			'  # a comment between two items keeps the list open',
			'  - "OTHER"',
			'---',
			''
		].join("\n"),
	);
	assert.ok(rule);
	assert.equal(rule.description, "commented");
	assert.deepEqual(
		rule.conditions.map((condition) => condition.source),
		["NEEDLE", "OTHER"],
	);

	const hashed = parseRule("hashed.md", ['---', 'description: "hash # kept"', "condition: '#tag'", '---', ''].join("\n"));
	assert.ok(hashed);
	assert.equal(hashed.description, "hash # kept");
	assert.ok(hashed.conditions[0].test("#tag"));
});

test("scope and globs accept a one-line sequence", () => {
	const rule = parseRule(
		"flow-scope.md",
		[
			'---',
			'description: "flow scope"',
			'scope: ["tool:edit(*.{ts,tsx})", "tool:write(*.{ts,tsx})"]',
			'globs: ["**/*.{ts,tsx}"]',
			'condition: "NEEDLE"',
			'---',
			''
		].join("\n"),
	);
	assert.ok(rule);
	assert.deepEqual(
		rule.scopes.map((scope) => scope.tool),
		["edit", "write"],
	);
	assert.equal(rule.globs.length, 1);
	assert.equal(matchingRules([rule], "write", "a/b/c.tsx", "NEEDLE").length, 1);
	assert.equal(matchingRules([rule], "write", "a/b/c.ts", "NEEDLE").length, 1);
	assert.equal(matchingRules([rule], "write", "a/b/c.md", "NEEDLE").length, 0);
});

test("compileCondition strips the inline flag group", () => {
	const multiline = compileCondition("(?m)^\\s*x := y\\.\\(T\\)");
	assert.ok(multiline);
	assert.ok(multiline.flags.includes("m"));
	assert.ok(multiline.test("a\n\tx := y.(T)\n"));
	assert.ok(compileCondition("(?m)^")?.test("a\nb"));
});

test("compilePathGlob matches paths and basenames", () => {
	assert.ok(compilePathGlob("*.go").test("pkg/x.go"));
	assert.ok(compilePathGlob("*.go").test("/abs/x.go"));
	assert.ok(!compilePathGlob("*.go").test("pkg/x.md"));
	assert.ok(!compilePathGlob("*_test.go").test("pkg/x.go"));
	assert.ok(compilePathGlob("*_test.go").test("pkg/x_test.go"));
	assert.ok(compilePathGlob("docs/swagger*").test("docs/swagger.yaml"));
	assert.ok(compilePathGlob("docs/swagger*").test("/repo/docs/swagger.yml"));
	assert.ok(compilePathGlob("**/*.go").test("a/b/c.go"));
	assert.ok(compilePathGlob("**/*.go").test("main.go"));
	assert.ok(compilePathGlob("a/**/b.go").test("a/b.go"));
	assert.ok(compilePathGlob("a/**/b.go").test("a/x/y/b.go"));
	assert.ok(!compilePathGlob("foo**/bar.go").test("foobar.go"));
	assert.ok(compilePathGlob("foo**/bar.go").test("fooX/bar.go"));
});

test("compilePathGlob expands brace alternation", () => {
	assert.ok(compilePathGlob("*.{ts,tsx}").test("a.ts"));
	assert.ok(compilePathGlob("*.{ts,tsx}").test("pkg/a.tsx"));
	assert.ok(!compilePathGlob("*.{ts,tsx}").test("a.js"));
	assert.ok(compilePathGlob("*.{ts,tsx,mts,cts}").test("pkg/x.mts"));
	assert.ok(compilePathGlob("**/*.{ts,tsx}").test("main.ts"));
	assert.ok(compilePathGlob("**/*.{ts,tsx}").test("a/b/c.tsx"));
	assert.ok(!compilePathGlob("**/*.{ts,tsx}").test("a/b/c.rs"));
	assert.ok(compilePathGlob("{a,b}/*.{go,rs}").test("b/y.rs"));
	assert.ok(!compilePathGlob("{a,b}/*.{go,rs}").test("c/x.go"));
	assert.ok(compilePathGlob("{a,{b,c}}/*.go").test("c/z.go"));
	assert.ok(!compilePathGlob("{a,{b,c}}/*.go").test("d/z.go"));
	assert.ok(compilePathGlob("x{a}").test("x{a}"));
});

test("payloadOf scans landed content only", () => {
	assert.deepEqual(payloadOf("write", { path: "a.go", content: "log.Fatal(1)" }), {
		path: "a.go",
		text: "log.Fatal(1)",
		parts: ["log.Fatal(1)"],
	});
	assert.deepEqual(
		payloadOf("edit", {
			path: "a.go",
			edits: [
				{ oldText: "old", newText: "one" },
				{ oldText: "old", newText: "two" },
			],
		}),
		{ path: "a.go", text: "one\ntwo", parts: ["one", "two"] },
	);
	assert.equal(payloadOf("write", {}), null);
	assert.equal(payloadOf("edit", { path: "a.go", edits: "nope" }), null);
	assert.equal(payloadOf("bash", { path: "a.go", command: "log.Fatal" }), null);
});

test("matchingRules honours scope, globs and condition", () => {
	const fatal = parseRule("no-fatal.md", FATAL_FIXTURE);
	const swagger = parseRule("generated-docs.md", SWAGGER_FIXTURE);
	const anywhere = parseRule("any.md", ["---", 'description: "any"', "condition:", "  - 'panic\\('", "---"].join("\n"));
	assert.ok(fatal && swagger && anywhere);

	assert.equal(matchingRules([fatal], "write", "pkg/a.go", 'log.Fatal("x")').length, 1);
	assert.equal(matchingRules([fatal], "write", "pkg/a.md", 'log.Fatal("x")').length, 0);
	assert.equal(matchingRules([swagger], "edit", "docs/swagger.yaml", "").length, 1);
	assert.equal(anywhere.scopes.length, 0);
	assert.equal(matchingRules([anywhere], "edit", "x.ts", "panic(x)").length, 1);
	assert.equal(matchingRules([anywhere], "write", "x.ts", "panic(x)").length, 1);
	assert.equal(matchingRules([anywhere], "write", "x.ts", "return err").length, 0);
});

test("a declared but unusable scope stops the rule from loading", () => {
	const badScope = parseRule(
		"bad-scope.md",
		["---", 'description: "bad"', 'scope: "edit(*.go)"', "condition:", "  - 'x'", "---"].join("\n"),
	);
	assert.equal(badScope, null);
	const textOnly = parseRule(
		"text-only.md",
		["---", 'description: "text"', 'scope: "text"', "condition:", "  - 'x'", "---"].join("\n"),
	);
	assert.equal(textOnly, null);
});

test("the globs gate needs a matching path", () => {
	const rule = parseRule(
		"globbed.md",
		["---", 'description: "globbed"', "globs:", '  - "**/*.go"', "condition:", "  - 'NEEDLE'", "---"].join("\n"),
	);
	assert.ok(rule);
	assert.equal(matchingRules([rule], "write", "main.go", "NEEDLE").length, 1);
	assert.equal(matchingRules([rule], "write", "a/b/c.go", "NEEDLE").length, 1);
	assert.equal(matchingRules([rule], "write", "notes.md", "NEEDLE").length, 0);
});

test("renderReminder prints the rule line and the rule path", () => {
	const fatal = parseRule("no-fatal.md", FATAL_FIXTURE);
	assert.ok(fatal);
	const text = renderReminder("write", [fatal], "~/.pi/agent/rules");
	for (const line of [
		"<rule-reminder>",
		"TTSR rule reminder for the write above: the content matched 1 rule.",
		"- no-fatal.md: No log.Fatal outside main: return the error instead",
		"Read the full rule, with explanation and examples, at ~/.pi/agent/rules/no-fatal.md",
		"</rule-reminder>",
	]) {
		assert.ok(text.includes(line), `missing line: ${line}`);
	}
	assert.ok(renderReminder("edit", [fatal, fatal], "~/.pi/agent/rules").includes("matched 2 rules"));
});

test("loadRules loads AST-only rules, skips triggerless files and reports a missing directory", () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ttsr-load-"));
	fs.writeFileSync(path.join(dir, "a.md"), FATAL_FIXTURE);
	fs.writeFileSync(
		path.join(dir, "b.md"),
		["---", 'description: "ast only"', "astCondition:", "  - 'x'", "---", ""].join("\n"),
	);
	fs.writeFileSync(path.join(dir, "c.md"), ["---", 'description: "no trigger at all"', "---", ""].join("\n"));
	const loaded = loadRules(dir);
	assert.deepEqual(
		loaded.rules.map((rule) => rule.file),
		["a.md", "b.md"],
	);
	assert.deepEqual(loaded.rules[1].astConditions, ["x"]);
	assert.deepEqual(loaded.skipped, ["c.md: not a ttsr rule (disabled, or no condition or usable scope)"]);
	fs.rmSync(dir, { recursive: true, force: true });
	assert.ok(loadRules(path.join(dir, "missing")).error?.includes("cannot read rules directory"));
});

test("hook appends the note to a matching write", async () => {
	harness.branch.length = 0;
	await fire("session_start", { type: "session_start", reason: "startup" });

	const result = await fire("tool_result", writeEvent("/tmp/x/main.go", 'log.Fatal("boom")'));
	assert.equal(result.content.length, 2);
	assert.equal(result.content[0].text, "Wrote 5 lines");
	assert.match(result.content[1].text, /- no-fatal\.md:/);
	assert.ok(result.content[1].text.includes(`${tempAgentDir}/rules/no-fatal.md`));
});

test("the same rule stays quiet inside the gap", async () => {
	await resetSession();
	assert.ok(await fire("tool_result", writeEvent("/tmp/x/main.go", "log.Fatal(1)")));
	assert.equal(await fire("tool_result", writeEvent("/tmp/x/other.go", "os.Exit(1)")), undefined);
});

test("the rule fires again once the gap passes", async () => {
	await resetSession();
	assert.ok(await fire("tool_result", writeEvent("/tmp/x/gap.go", "log.Fatal(1)")));
	harness.turn(REPEAT_GAP_TURNS - 1);
	assert.equal(await fire("tool_result", writeEvent("/tmp/x/gap.go", "log.Fatal(1)")), undefined);
	harness.turn();
	const result = await fire("tool_result", writeEvent("/tmp/x/gap.go", "log.Fatal(1)"));
	assert.ok(result, "reminder expected after the gap");
	assert.match(result.content[1].text, /no-fatal\.md/);
});

test("errors, other tools and non-Go paths are ignored", async () => {
	await resetSession();
	assert.equal(await fire("tool_result", { ...writeEvent("/tmp/x/main.go", "log.Fatal(1)"), isError: true }), undefined);
	assert.equal(
		await fire("tool_result", { ...writeEvent("/tmp/x/main.go", "log.Fatal(1)"), toolName: "bash" }),
		undefined,
	);
	assert.equal(await fire("tool_result", writeEvent("/tmp/x/notes.md", "log.Fatal(1)")), undefined);
});

test("two matching rules share one note", async () => {
	await resetSession();
	const result = await fire("tool_result", writeEvent("/tmp/x/main.go", 'log.Fatal(1)\npanic("x")'));
	assert.equal(result.content.length, 2);
	const note = result.content[1].text;
	assert.match(note, /matched 2 rules/);
	assert.ok(note.includes("- no-fatal.md:"));
	assert.ok(note.includes("- no-panic.md: No panic in request paths"));
});

test("edit matches landed text only", async () => {
	await resetSession();
	assert.equal(
		await fire(
			"tool_result",
			editEvent("/tmp/x/a.go", [{ oldText: 'panic("old")', newText: "return err" }], "call-edit-1"),
		),
		undefined,
	);
	const hit = await fire(
		"tool_result",
		editEvent("/tmp/x/a.go", [{ oldText: "old", newText: 'panic("boom")' }], "call-edit-2"),
	);
	assert.match(hit.content[1].text, /- no-panic\.md:/);
});

test("sibling calls in one turn keep separate rule ledgers", async () => {
	await resetSession();
	const first = await fire("tool_result", writeEvent("/tmp/x/a.go", "log.Fatal(1)"));
	assert.match(first.content[1].text, /- no-fatal\.md:/);
	assert.ok(!first.content[1].text.includes("no-panic.md"));
	const second = await fire("tool_result", { ...writeEvent("/tmp/x/b.go", 'panic("x")'), toolCallId: "call-2" });
	assert.match(second.content[1].text, /- no-panic\.md:/);
	assert.ok(!second.content[1].text.includes("no-fatal.md"));
	assert.equal(await fire("tool_result", { ...writeEvent("/tmp/x/c.go", "os.Exit(1)"), toolCallId: "call-3" }), undefined);
});

test("matching stops at the scan cap", () => {
	const rule = parseRule("needle.md", ["---", 'description: "needle"', "condition:", "  - 'NEEDLE'", "---"].join("\n"));
	assert.ok(rule);
	assert.equal(matchingRules([rule], "write", "a.go", `NEEDLE${"x".repeat(MAX_SCAN_CHARS)}`).length, 1);
	assert.equal(matchingRules([rule], "write", "a.go", `${"x".repeat(MAX_SCAN_CHARS)}NEEDLE`).length, 0);
});

test("the hook fires for a one-line condition rule", async () => {
	await resetSession();
	const hit = await fire("tool_result", writeEvent("/tmp/x/a.ts", "const x = await import('./x');"));
	assert.ok(hit, "reminder expected for the one-line condition");
	const note = hit.content[1].text;
	assert.match(note, /- ts-no-dynamic-import\.md:/);
	assert.match(note, /- ts-one-line-flow\.md:/);
});
