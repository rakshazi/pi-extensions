import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";

import { loadRules, matchingRules, parseFrontmatter, parseRule } from "./rules.ts";

function rule(...front: string[]): string {
	return ["---", ...front, "---", ""].join("\n");
}

test("enabled: false drops the rule, as omp does", () => {
	assert.equal(parseRule("off.md", rule('description: "off"', "enabled: false", "condition: 'x'")), null);
	assert.equal(parseRule("off.md", rule('description: "off"', "enabled: False", "condition: 'x'")), null);
	assert.ok(parseRule("on.md", rule('description: "on"', "enabled: true", "condition: 'x'")));
	assert.ok(parseRule("bare.md", rule('description: "bare"', "condition: 'x'")));
});

test("kebab-case keys are read as camelCase", () => {
	const front = parseFrontmatter(rule('description: "k"', "ast-condition:", "  - 'a'", "  - 'b'", "repeat-mode: once"));
	assert.ok(front);
	assert.deepEqual(front.astCondition, ["a", "b"]);
	assert.equal(front.repeatMode, "once");
	assert.equal(front["ast-condition"], undefined);
});

test("the legacy trigger keys stand in for condition", () => {
	const snake = parseRule("snake.md", rule('description: "s"', "ttsr_trigger: 'x'"));
	assert.deepEqual(snake?.conditions.map((condition) => condition.source), ["x"]);
	const camel = parseRule("camel.md", rule('description: "c"', "ttsrTrigger: 'x'"));
	assert.deepEqual(camel?.conditions.map((condition) => condition.source), ["x"]);
	const both = parseRule("both.md", rule('description: "b"', "condition: 'y'", "ttsr_trigger: 'x'"));
	assert.deepEqual(both?.conditions.map((condition) => condition.source), ["y"]);
	const camelLoses = parseRule("cl.md", rule('description: "c"', "condition: 'y'", "ttsrTrigger: 'x'"));
	assert.deepEqual(camelLoses?.conditions.map((condition) => condition.source), ["y"]);
	const snakeFirst = parseRule("sf.md", rule('description: "s"', "ttsrTrigger: 'c'", "ttsr_trigger: 's'"));
	assert.deepEqual(snakeFirst?.conditions.map((condition) => condition.source), ["s"]);
});

test("conditions is no key of ours, exactly as in omp", () => {
	const problems: string[] = [];
	assert.equal(parseRule("plural.md", rule('description: "p"', "conditions: 'x'"), problems), null);
	assert.deepEqual(problems, []);
	const beside = parseRule("beside.md", rule('description: "b"', "condition: 'y'", "conditions: 'x'"));
	assert.deepEqual(beside?.conditions.map((condition) => condition.source), ["y"]);
});

test("a bare condition key is null and falls through to the legacy key", () => {
	const bare = parseRule("bare.md", rule('description: "b"', "condition:", "ttsr_trigger: 'x'"));
	assert.deepEqual(bare?.conditions.map((condition) => condition.source), ["x"]);
	const problems: string[] = [];
	assert.equal(parseRule("empty.md", rule('description: "e"', "condition: []", "ttsr_trigger: 'x'"), problems), null);
	assert.deepEqual(problems, ["empty.md: no usable condition"]);
});

test("an empty condition never becomes a match-everything rule", () => {
	for (const line of ["condition: ''", "condition: '   '", "ttsr_trigger: ''"]) {
		const problems: string[] = [];
		assert.equal(parseRule("blank.md", rule('description: "b"', line), problems), null, line);
		assert.deepEqual(problems, ["blank.md: no usable condition"], line);
	}
});

test("a glob token is trimmed before it is compiled", () => {
	const padded = parseRule("pad.md", rule('description: "p"', "condition: ' *.rs '"));
	assert.ok(padded);
	assert.equal(matchingRules([padded], "write", "src/a.rs", "x").length, 1);
});

test("a glob-shaped condition is scope shorthand", () => {
	const anyRust = parseRule("rs.md", rule('description: "rs"', "condition: '*.rs'"));
	assert.ok(anyRust);
	assert.equal(matchingRules([anyRust], "write", "src/a.rs", "fn main() {}").length, 1);
	assert.equal(matchingRules([anyRust], "edit", "src/a.rs", "").length, 1);
	assert.equal(matchingRules([anyRust], "write", "src/a.go", "fn main() {}").length, 0);

	const unsafeRust = parseRule("unsafe.md", rule('description: "u"', "condition: ['*.rs', 'unsafe']"));
	assert.ok(unsafeRust);
	assert.equal(matchingRules([unsafeRust], "write", "a.rs", "unsafe { x }").length, 1);
	assert.equal(matchingRules([unsafeRust], "write", "a.rs", "let x = 1;").length, 0);
	assert.equal(matchingRules([unsafeRust], "write", "a.go", "unsafe.Pointer(x)").length, 0);

	const swagger = parseRule("sw.md", rule('description: "sw"', "condition: 'docs/swagger*'"));
	assert.ok(swagger);
	assert.equal(matchingRules([swagger], "write", "/repo/docs/swagger.yaml", "x").length, 1);
	assert.equal(matchingRules([swagger], "write", "/repo/main.go", "docs/swagger").length, 0);
});

test("a declared scope is kept beside the inferred one", () => {
	const mixed = parseRule("mixed.md", rule('description: "m"', 'scope: "tool:write(*.go)"', "condition: '*.rs'"));
	assert.ok(mixed);
	assert.equal(matchingRules([mixed], "write", "a.go", "x").length, 1);
	assert.equal(matchingRules([mixed], "edit", "a.rs", "x").length, 1);
	assert.equal(matchingRules([mixed], "edit", "a.go", "x").length, 0);
});

test("a regex that merely contains glob characters stays a regex", () => {
	const any = parseRule("any.md", rule('description: "a"', "condition: '.*'"));
	assert.deepEqual(any?.scopes, []);
	const fatal = parseRule("fatal.md", rule('description: "f"', String.raw`condition: 'log\.Fatal'`));
	assert.deepEqual(fatal?.scopes, []);
	assert.equal(fatal?.conditions[0].source, String.raw`log\.Fatal`);
});

test("loadRules reports broken rules and stays silent about the rest", () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ttsr-problems-"));
	const put = (name: string, ...front: string[]) => fs.writeFileSync(path.join(dir, name), rule(...front));
	put("a-bad-regex.md", 'description: "a"', "condition: '('");
	put("b-half-bad.md", 'description: "b"', "condition: ['ok', '(']");
	put("c-no-description.md", "condition: 'x'");
	put("d-bad-scope.md", 'description: "d"', 'scope: "text"', "condition: 'x'");
	put("e-disabled.md", 'description: "e"', "enabled: false", "condition: '('");
	put("f-rulebook.md", 'description: "f"', "globs:", '  - "**/*.go"');
	put("g-empty.md", 'description: "g"', "condition: []");
	put("h-judged.md", 'description: "h"', "question: is this a real violation?");

	const loaded = loadRules(dir);
	fs.rmSync(dir, { recursive: true, force: true });

	assert.deepEqual(
		loaded.rules.map((loadedRule) => [loadedRule.file, loadedRule.description]),
		[
			["b-half-bad.md", "b"],
			["c-no-description.md", "c-no-description"],
		],
	);
	assert.equal(loaded.skipped.length, 6);
	assert.deepEqual(loaded.problems, [
		'a-bad-regex.md: condition "(" does not compile',
		'b-half-bad.md: condition "(" does not compile',
		"d-bad-scope.md: scope has no usable tool token",
		"g-empty.md: no usable condition",
		"h-judged.md: a question-only rule needs omp's judge model and cannot run here",
	]);
});

test("a question beside a condition is ignored and the rule runs on its prefilter", () => {
	const problems: string[] = [];
	const judged = parseRule("j.md", rule('description: "j"', "condition: 'x'", "question: really?"), problems);
	assert.deepEqual(judged?.conditions.map((condition) => condition.source), ["x"]);
	assert.deepEqual(problems, []);
	assert.equal(parseRule("list.md", rule('description: "l"', 'question: ["really?"]'), problems), null);
	assert.deepEqual(problems, ["list.md: no usable condition"]);
});

test("a missing rules directory has no problems list to report", () => {
	const loaded = loadRules(path.join(os.tmpdir(), "ttsr-definitely-missing"));
	assert.deepEqual(loaded.problems, []);
	assert.ok(loaded.error);
});
