import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, test } from "node:test";

import rulebooks, { INJECTION_ENTRY_TYPE } from "./index.ts";
import {
	compilePathGlob,
	loadRulebooks,
	matchingRulebooks,
	parseRulebook,
	pathOf,
	renderRulebooks,
	splitFrontmatter,
} from "./rules.ts";

const GO_FIXTURE = `---
description: "Go style: naming, errors, tests"
globs:
  - "**/*.go"
---

# Go style

Use the method form for helpers.
`;

const GO_MODERN_FIXTURE = `---
description: "Go idioms worth preferring"
globs:
  - "**/*.go"
---

# Go idioms worth preferring

Return early instead of nesting.
`;

const FATAL_FIXTURE = `---
description: "No log.Fatal outside main: return the error instead"
scope: "tool:edit(*.go), tool:write(*.go)"
interruptMode: never
condition:
  - 'log\\.Fatal|os\\.Exit\\('
---

os.Exit skips every deferred call and kills the process mid-flight.
`;

const AST_FIXTURE = `---
description: "Flag errors.As with a target pointer"
scope: "tool:edit(*.go), tool:write(*.go)"
interruptMode: never
astCondition:
  - "errors.As($ERR, &$T)"
---

Prefer the typed helper.
`;

const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
const tempAgentDir = fs.mkdtempSync(path.join(os.tmpdir(), "rulebooks-"));
const fixtureRulesDir = path.join(tempAgentDir, "rules");
fs.mkdirSync(fixtureRulesDir);
fs.writeFileSync(path.join(fixtureRulesDir, "style.md"), GO_FIXTURE);
fs.writeFileSync(path.join(fixtureRulesDir, "style-idioms.md"), GO_MODERN_FIXTURE);
process.env.PI_CODING_AGENT_DIR = tempAgentDir;

after(() => {
	if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
	else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
	fs.rmSync(tempAgentDir, { recursive: true, force: true });
});

test("parseRulebook reads description, globs and body", () => {
	const book = parseRulebook("style.md", GO_FIXTURE);
	assert.ok(book);
	assert.equal(book.file, "style.md");
	assert.equal(book.description, "Go style: naming, errors, tests");
	assert.equal(book.globs.length, 1);
	assert.ok(book.globs[0].test("pkg/x.go"));
	assert.ok(book.body.startsWith("# Go style"));
	assert.ok(!book.body.includes("---"));
});

test("a rule with a condition is not a rulebook", () => {
	assert.equal(parseRulebook("no-fatal.md", FATAL_FIXTURE), null);
});

test("a file without globs is not a rulebook", () => {
	assert.equal(parseRulebook("as-target.md", AST_FIXTURE), null);
});

test("a rulebook without a description falls back to the file stem", () => {
	const book = parseRulebook("style.md", ["---", "globs:", '  - "**/*.go"', "---", "", "# Body"].join("\n"));
	assert.ok(book);
	assert.equal(book.description, "style");
});

test("a rulebook without a body is not loaded", () => {
	const empty = parseRulebook(
		"empty.md",
		["---", 'description: "empty"', "globs:", '  - "**/*.go"', "---", ""].join("\n"),
	);
	assert.equal(empty, null);
});

function book(...front: string[]): string {
	return ["---", ...front, "---", "", "# Body"].join("\n");
}

test("enabled: false switches a rulebook off, as omp does", () => {
	assert.equal(parseRulebook("off.md", book("enabled: false", "globs:", '  - "**/*.go"')), null);
	assert.equal(parseRulebook("off.md", book("enabled: False", 'globs: "**/*.go"')), null);
	assert.ok(parseRulebook("on.md", book("enabled: true", 'globs: "**/*.go"')));
});

test("globs accept a scalar, a one-line list and a trailing comment", () => {
	const flow = parseRulebook("flow.md", book('globs: ["**/*.go", \'*.mod\']'));
	assert.ok(flow);
	assert.equal(flow.globs.length, 2);
	assert.equal(matchingRulebooks([flow], "pkg/a.go").length, 1);
	assert.equal(matchingRulebooks([flow], "go.mod").length, 1);
	assert.equal(matchingRulebooks([flow], "a.rs").length, 0);

	const commented = parseRulebook("c.md", book("# which files", 'globs: "**/*.go" # go files'));
	assert.ok(commented);
	assert.equal(matchingRulebooks([commented], "a.go").length, 1);

	const hash = parseRulebook("h.md", book('globs: "docs/#*.md"'));
	assert.ok(hash);
	assert.equal(matchingRulebooks([hash], "docs/#notes.md").length, 1);
});

test("kebab-case keys are read as camelCase", () => {
	const split = splitFrontmatter(book("always-apply: true", "ast-condition:", "  - 'a'", 'globs: "*.go"'));
	assert.ok(split);
	assert.equal(split.front.alwaysApply, "true");
	assert.deepEqual(split.front.astCondition, ["a"]);
	assert.equal(split.front["ast-condition"], undefined);
});

test("any TTSR trigger takes the file away from rulebooks", () => {
	const globs = 'globs: "**/*.go"';
	assert.equal(parseRulebook("ast.md", book(globs, "astCondition:", '  - "errors.As($E, &$T)"')), null);
	assert.equal(parseRulebook("kebab.md", book(globs, "ast-condition:", '  - "x"')), null);
	assert.equal(parseRulebook("snake.md", book(globs, "ttsr_trigger: 'x'")), null);
	assert.equal(parseRulebook("camel.md", book(globs, "ttsrTrigger: 'x'")), null);
	assert.equal(parseRulebook("judged.md", book(globs, 'question: "is this bad?"')), null);
	assert.equal(parseRulebook("cond.md", book(globs, "condition: 'x'")), null);
});

test("only a string question makes a judged rule, as in omp", () => {
	const globs = 'globs: "**/*.go"';
	assert.ok(parseRulebook("list.md", book(globs, 'question: ["is this bad?"]')));
	assert.ok(parseRulebook("blank.md", book(globs, "question: ''")));
	assert.equal(parseRulebook("judged.md", book(globs, "question: is this bad?")), null);
});

test("an alwaysApply rulebook matches every path and needs no globs", () => {
	const always = parseRulebook("house.md", book("alwaysApply: true"));
	assert.ok(always);
	assert.equal(always.description, "house");
	for (const filePath of ["main.go", "docs/README.md", "/abs/deep/x.rs", "Makefile"]) {
		assert.equal(matchingRulebooks([always], filePath).length, 1, filePath);
	}

	const kebab = parseRulebook("kebab.md", book("always-apply: True"));
	assert.ok(kebab);
	assert.equal(matchingRulebooks([kebab], "anything.txt").length, 1);

	const globsIgnored = parseRulebook("wide.md", book("alwaysApply: true", 'globs: "**/*.go"'));
	assert.ok(globsIgnored);
	assert.equal(matchingRulebooks([globsIgnored], "notes.md").length, 1, "omp ignores globs on an alwaysApply rule");
});

test("alwaysApply does not override the other gates", () => {
	assert.equal(parseRulebook("off.md", book("alwaysApply: true", "enabled: false")), null);
	assert.equal(parseRulebook("ttsr.md", book("alwaysApply: true", "condition: 'x'")), null);
	assert.equal(parseRulebook("false.md", book("alwaysApply: false")), null);
	assert.equal(parseRulebook("nobody.md", ["---", "alwaysApply: true", "---", ""].join("\n")), null);
	const scoped = parseRulebook("scoped.md", book("alwaysApply: false", 'globs: "**/*.go"'));
	assert.ok(scoped);
	assert.equal(matchingRulebooks([scoped], "notes.md").length, 0);
});

test("an empty or bare trigger key leaves the file a rulebook", () => {
	const globs = 'globs: "**/*.go"';
	assert.ok(parseRulebook("bare.md", book(globs, "condition:")));
	assert.ok(parseRulebook("empty.md", book(globs, "condition: []")));
	assert.ok(parseRulebook("blank.md", book(globs, "condition: ''")));
	assert.ok(parseRulebook("plural.md", book(globs, "conditions: 'x'")));
});

test("compilePathGlob expands brace alternation", () => {
	assert.ok(compilePathGlob("*.{ts,tsx}").test("a.ts"));
	assert.ok(compilePathGlob("*.{ts,tsx}").test("pkg/a.tsx"));
	assert.ok(!compilePathGlob("*.{ts,tsx}").test("a.js"));
	assert.ok(compilePathGlob("src/{a,{b,c}}/*.go").test("src/c/x.go"));
	assert.ok(compilePathGlob("a{b}.go").test("a{b}.go"));
});

test("compilePathGlob matches a Go path at any depth", () => {
	assert.ok(compilePathGlob("**/*.go").test("main.go"));
	assert.ok(compilePathGlob("**/*.go").test("a/b/c.go"));
	assert.ok(!compilePathGlob("**/*.go").test("notes.md"));
});

test("loadRulebooks keeps the glob-only files and reports the rest", () => {
	const dir = path.join(tempAgentDir, "load-src");
	fs.mkdirSync(dir, { recursive: true });
	fs.writeFileSync(path.join(dir, "a-style.md"), GO_FIXTURE);
	fs.writeFileSync(path.join(dir, "b-cond.md"), FATAL_FIXTURE);
	fs.writeFileSync(path.join(dir, "c-ast.md"), AST_FIXTURE);
	fs.writeFileSync(path.join(dir, "d-plain.md"), "# Plain note\n");
	const loaded = loadRulebooks(dir);
	assert.equal(loaded.books.length, 1);
	assert.equal(loaded.books[0].file, "a-style.md");
	assert.deepEqual(loaded.skipped, [
		"b-cond.md: not a rulebook (disabled, a TTSR rule, or missing a body or both globs and alwaysApply)",
		"c-ast.md: not a rulebook (disabled, a TTSR rule, or missing a body or both globs and alwaysApply)",
		"d-plain.md: not a rulebook (disabled, a TTSR rule, or missing a body or both globs and alwaysApply)",
	]);
});

test("loadRulebooks reports a missing directory", () => {
	const missing = path.join(tempAgentDir, "missing");
	const loaded = loadRulebooks(missing);
	assert.deepEqual(loaded.books, []);
	assert.deepEqual(loaded.skipped, []);
	assert.equal(loaded.error, `cannot read rules directory ${missing}`);
});

test("matchingRulebooks gates on the path", () => {
	const book = parseRulebook("style.md", GO_FIXTURE);
	assert.ok(book);
	assert.deepEqual(matchingRulebooks([book], "/repo/pkg/main.go"), [book]);
	assert.deepEqual(matchingRulebooks([book], "/repo/notes.md"), []);
});

test("pathOf reads the path of read, write and edit", () => {
	assert.equal(pathOf({ path: "/tmp/x/main.go", offset: 1, limit: 10 }), "/tmp/x/main.go");
	assert.equal(pathOf({ path: "/tmp/x/main.go", content: "package main" }), "/tmp/x/main.go");
	assert.equal(pathOf({ path: "/tmp/x/main.go", edits: [] }), "/tmp/x/main.go");
	assert.equal(pathOf({ command: "ls" }), null);
	assert.equal(pathOf({}), null);
});

test("renderRulebooks prints one block per rulebook", () => {
	const modern = parseRulebook("style-idioms.md", GO_MODERN_FIXTURE);
	const go = parseRulebook("style.md", GO_FIXTURE);
	assert.ok(modern && go);
	const text = renderRulebooks("read", [modern, go], "~/.pi/agent/rules");
	assert.ok(text.startsWith("<rulebook-reminder>"));
	assert.ok(text.endsWith("</rulebook-reminder>"));
	assert.ok(text.includes("The read above touched a path covered by 2 rulebooks."));
	assert.ok(text.includes('<rulebook path="~/.pi/agent/rules/style.md">'));
	assert.ok(text.includes("Use the method form for helpers."));
	assert.ok(text.includes("</rulebook>"));
	assert.ok(renderRulebooks("read", [go], "~/.pi/agent/rules").includes("covered by 1 rulebook."));
});

type Handler = (event: unknown, ctx: unknown) => unknown;

const handlers = new Map<string, Handler[]>();
const sessionEntries: Array<Record<string, unknown>> = [];
const notes: string[] = [];
let entryCounter = 0;

const pi = {
	on(event: string, handler: Handler) {
		const list = handlers.get(event) ?? [];
		list.push(handler);
		handlers.set(event, list);
		return () => {};
	},
	appendEntry(customType: string, data?: unknown) {
		entryCounter += 1;
		sessionEntries.push({ type: "custom", customType, data, id: `e${entryCounter}` });
	},
};
rulebooks(pi as never);

function context() {
	return {
		ui: {
			notify(text: string) {
				notes.push(text);
			},
		},
		sessionManager: { getBranch: () => sessionEntries },
	};
}

async function fire(event: string, payload: unknown): Promise<any> {
	let result: unknown;
	for (const handler of handlers.get(event) ?? []) {
		const value = await handler(payload, context());
		if (value !== undefined) result = value;
	}
	return result;
}

function readEvent(filePath: string, text = "package main\n") {
	return {
		type: "tool_result",
		toolName: "read",
		toolCallId: "call-read-1",
		input: { path: filePath, offset: 1, limit: 2000 },
		content: [{ type: "text", text }],
		isError: false,
	};
}

async function resetSession(): Promise<void> {
	sessionEntries.length = 0;
	await fire("session_start", { type: "session_start", reason: "reload" });
}

test("hook injects the rulebook on the first read", async () => {
	await resetSession();
	const result = await fire("tool_result", readEvent("/tmp/x/main.go"));
	assert.equal(result.content.length, 2);
	assert.equal(result.content[0].text, "package main\n");
	const note = result.content[1].text;
	assert.ok(note.includes("<rulebook-reminder>"));
	assert.ok(note.includes(`<rulebook path="${fixtureRulesDir}/style.md">`));
	assert.ok(note.includes("Use the method form for helpers."));
});

test("a second matching path stays silent in the same session", async () => {
	await resetSession();
	assert.ok(await fire("tool_result", readEvent("/tmp/x/main.go")));
	assert.equal(await fire("tool_result", readEvent("/tmp/x/other.go")), undefined);
});

test("errors, other tools and unmatched paths are ignored", async () => {
	await resetSession();
	assert.equal(await fire("tool_result", { ...readEvent("/tmp/x/main.go"), isError: true }), undefined);
	assert.equal(await fire("tool_result", { ...readEvent("/tmp/x/main.go"), toolName: "bash" }), undefined);
	assert.equal(await fire("tool_result", readEvent("/tmp/x/notes.md")), undefined);
});

test("two matching rulebooks share one block, sorted by file name", async () => {
	await resetSession();
	const result = await fire("tool_result", readEvent("/tmp/x/main.go"));
	assert.equal(result.content.length, 2);
	const note = result.content[1].text;
	assert.ok(note.includes("covered by 2 rulebooks"));
	const modernAt = note.indexOf(`${fixtureRulesDir}/style-idioms.md`);
	const goAt = note.indexOf(`${fixtureRulesDir}/style.md`);
	assert.ok(modernAt !== -1);
	assert.ok(goAt !== -1);
	assert.ok(modernAt < goAt);
});

test("the read result keeps its structured content", async () => {
	await resetSession();
	const structured = { file: { path: "/tmp/x/main.go", text: "package main\n" } };
	const event = { ...readEvent("/tmp/x/main.go"), structuredContent: structured };
	const result = await fire("tool_result", event);
	assert.equal(result.structuredContent, structured);
	assert.equal(result.content[0], event.content[0]);
	assert.ok(result.content[1].text.includes("<rulebook-reminder>"));
});

test("the injection is recorded as a session entry", async () => {
	await resetSession();
	await fire("tool_result", readEvent("/tmp/x/main.go"));
	assert.equal(sessionEntries.length, 1);
	assert.equal(INJECTION_ENTRY_TYPE, "rulebook-injection");
	assert.equal(sessionEntries[0].customType, INJECTION_ENTRY_TYPE);
	assert.deepEqual((sessionEntries[0].data as { rules: string[] }).rules, ["style-idioms.md", "style.md"]);
});

test("a resumed session does not inject again", async () => {
	await resetSession();
	await fire("tool_result", readEvent("/tmp/x/main.go"));
	await fire("session_start", { type: "session_start", reason: "resume" });
	assert.equal(await fire("tool_result", readEvent("/tmp/x/fresh.go")), undefined);
});

test("a missing rules directory reports an error and injects nothing", async () => {
	const absent = path.join(tempAgentDir, "absent");
	fs.mkdirSync(absent, { recursive: true });
	process.env.PI_CODING_AGENT_DIR = absent;
	try {
		sessionEntries.length = 0;
		notes.length = 0;
		await fire("session_start", { type: "session_start", reason: "startup" });
		const reported = notes.find((text) => text.startsWith("rulebooks: cannot read rules directory"));
		assert.ok(reported);
		assert.equal(await fire("tool_result", readEvent("/tmp/x/main.go")), undefined);
	} finally {
		process.env.PI_CODING_AGENT_DIR = tempAgentDir;
	}
});

test("a compaction that drops the injection lets it fire again", async () => {
	await resetSession();
	await fire("tool_result", readEvent("/tmp/x/main.go"));
	sessionEntries.push({ type: "compaction", id: "c-drop", firstKeptEntryId: "c-drop" });
	await fire("session_compact", { type: "session_compact", reason: "manual" });
	const result = await fire("tool_result", readEvent("/tmp/x/fresh.go"));
	assert.ok(result);
	assert.ok(result.content[1].text.includes("<rulebook-reminder>"));
	assert.ok(result.content[1].text.includes("covered by 2 rulebooks"));
});

test("a compaction that keeps the injection stays quiet", async () => {
	await resetSession();
	await fire("tool_result", readEvent("/tmp/x/main.go"));
	const injectedId = sessionEntries[0].id;
	sessionEntries.push({ type: "compaction", id: "c-keep", firstKeptEntryId: injectedId });
	await fire("session_compact", { type: "session_compact", reason: "manual" });
	assert.equal(await fire("tool_result", readEvent("/tmp/x/fresh.go")), undefined);
});
