import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, test } from "node:test";

import { type Harness, makeHarness, writeEvent } from "./harness.ts";
import { INJECTION_ENTRY_TYPE, REPEAT_GAP_TURNS } from "./index.ts";
import { parseRule } from "./rules.ts";

const FILE = "no-fatal.md";

function fatalRule(...extra: string[]): string {
	return [
		"---",
		'description: "No log.Fatal outside main"',
		'scope: "tool:edit(*.go), tool:write(*.go)"',
		...extra,
		"condition:",
		String.raw`  - 'log\.Fatal'`,
		"---",
		"",
	].join("\n");
}

const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
const tempDirs: string[] = [];

after(() => {
	if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
	else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
	for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

/** Points the extension at a fresh rules dir holding one rule file, and returns that dir. */
function useRule(text: string, file = FILE): string {
	const agentDir = fs.mkdtempSync(path.join(os.tmpdir(), "ttsr-ledger-"));
	tempDirs.push(agentDir);
	fs.mkdirSync(path.join(agentDir, "rules"));
	fs.writeFileSync(path.join(agentDir, "rules", file), text);
	process.env.PI_CODING_AGENT_DIR = agentDir;
	return path.join(agentDir, "rules");
}

async function start(branch: unknown[] = [], reason = "startup"): Promise<Harness> {
	const harness = makeHarness(branch);
	await harness.fire("session_start", { type: "session_start", reason });
	return harness;
}

const fatalWrite = () => writeEvent("/tmp/x/main.go", "log.Fatal(1)");
const injections = (harness: Harness) =>
	harness.branch.filter((entry) => (entry as { customType?: string }).customType === INJECTION_ENTRY_TYPE);

test("parseRule keeps a known repeatMode and drops an unknown one", () => {
	for (const mode of ["once", "after-gap", "always"]) {
		assert.equal(parseRule(FILE, fatalRule(`repeatMode: ${mode}`))?.repeatMode, mode);
	}
	assert.equal(parseRule(FILE, fatalRule("repeat-mode: once"))?.repeatMode, "once");
	const unknown = parseRule(FILE, fatalRule("repeatMode: sometimes"));
	assert.ok(unknown);
	assert.equal("repeatMode" in unknown, false);
});

test("an injection writes exactly one ledger entry, a filtered call writes none", async () => {
	useRule(fatalRule());
	const harness = await start();
	harness.turn(3);

	assert.ok(await harness.fire("tool_result", fatalWrite()));
	assert.deepEqual(injections(harness), [{ type: "custom", customType: INJECTION_ENTRY_TYPE, data: { rules: [FILE], at: 3 } }]);

	assert.equal(await harness.fire("tool_result", fatalWrite()), undefined);
	assert.equal(injections(harness).length, 1);
});

test("the default mode repeats after the gap and no sooner", async () => {
	useRule(fatalRule());
	const harness = await start();
	assert.ok(await harness.fire("tool_result", fatalWrite()));
	harness.turn(REPEAT_GAP_TURNS - 1);
	assert.equal(await harness.fire("tool_result", fatalWrite()), undefined);
	harness.turn();
	assert.ok(await harness.fire("tool_result", fatalWrite()));
});

test("a once rule never repeats", async () => {
	useRule(fatalRule("repeatMode: once"));
	const harness = await start();
	assert.ok(await harness.fire("tool_result", fatalWrite()));
	harness.turn(REPEAT_GAP_TURNS + 1);
	assert.equal(await harness.fire("tool_result", fatalWrite()), undefined);
});

test("an always rule repeats on the next turn, never inside the same one", async () => {
	useRule(fatalRule("repeatMode: always"));
	const harness = await start();
	assert.ok(await harness.fire("tool_result", fatalWrite()));
	assert.equal(await harness.fire("tool_result", fatalWrite()), undefined);
	harness.turn();
	assert.ok(await harness.fire("tool_result", fatalWrite()));
});

test("a suppressed rule is left out of the entry, so its cooldown is not refreshed", async () => {
	const rulesDir = useRule(fatalRule());
	fs.writeFileSync(
		path.join(rulesDir, "no-panic.md"),
		["---", 'description: "No panic"', "repeatMode: always", String.raw`condition: 'panic\('`, "---", ""].join("\n"),
	);
	const harness = await start();
	const both = () => writeEvent("/tmp/x/main.go", 'log.Fatal(1)\npanic("x")');

	assert.match((await harness.fire("tool_result", both())).content[1].text, /matched 2 rules/);
	for (let turn = 1; turn < REPEAT_GAP_TURNS; turn++) {
		harness.turn();
		const note = (await harness.fire("tool_result", both())).content[1].text;
		assert.match(note, /matched 1 rule\b/);
		assert.match(note, /no-panic\.md/);
	}
	assert.deepEqual((injections(harness).at(-1) as { data: unknown }).data, {
		rules: ["no-panic.md"],
		at: REPEAT_GAP_TURNS - 1,
	});

	harness.turn();
	assert.match((await harness.fire("tool_result", both())).content[1].text, /matched 2 rules/);
});

test("a resumed session keeps the cooldown and the clock", async () => {
	useRule(fatalRule());
	const first = await start();
	first.turn(4);
	assert.ok(await first.fire("tool_result", fatalWrite()));
	first.turn(2);

	const resumed = await start(first.branch, "resume");
	assert.equal(await resumed.fire("tool_result", fatalWrite()), undefined);
	resumed.turn(REPEAT_GAP_TURNS - 3);
	assert.equal(await resumed.fire("tool_result", fatalWrite()), undefined);
	resumed.turn();
	assert.ok(await resumed.fire("tool_result", fatalWrite()));
});

test("a once rule stays quiet across a resume", async () => {
	useRule(fatalRule("repeatMode: once"));
	const first = await start();
	assert.ok(await first.fire("tool_result", fatalWrite()));

	const resumed = await start(first.branch, "resume");
	resumed.turn(REPEAT_GAP_TURNS * 5);
	assert.equal(await resumed.fire("tool_result", fatalWrite()), undefined);
});

test("a branch without the injection entry fires again, no event needed", async () => {
	useRule(fatalRule("repeatMode: once"));
	const harness = await start();
	assert.ok(await harness.fire("tool_result", fatalWrite()));
	assert.equal(await harness.fire("tool_result", fatalWrite()), undefined);
	harness.branch.length = 0;
	assert.ok(await harness.fire("tool_result", fatalWrite()));
});

test("a malformed ledger entry is ignored", async () => {
	useRule(fatalRule("repeatMode: once"));
	const branch: unknown[] = [
		{ type: "custom", customType: INJECTION_ENTRY_TYPE, data: { rules: [FILE] } },
		{ type: "custom", customType: INJECTION_ENTRY_TYPE, data: { rules: FILE, at: 0 } },
		{ type: "custom", customType: INJECTION_ENTRY_TYPE },
		{ type: "custom", customType: "rulebook-injection", data: { rules: [FILE], at: 0 } },
	];
	const harness = await start(branch);
	assert.ok(await harness.fire("tool_result", fatalWrite()));
});

test("a failing appendEntry still delivers the note and says so", async () => {
	useRule(fatalRule());
	const harness = await start();
	harness.pi.appendEntry = () => {
		throw new Error("disk full");
	};
	const result = await harness.fire("tool_result", fatalWrite());
	assert.match(result.content[1].text, /no-fatal\.md/);
	assert.deepEqual(harness.warnings, ["ttsr could not record the injection: disk full"]);
});

test("structuredContent survives the note", async () => {
	useRule(fatalRule("repeatMode: always"));
	const harness = await start();
	const structured = await harness.fire("tool_result", { ...fatalWrite(), structuredContent: { ok: true } });
	assert.deepEqual(structured.structuredContent, { ok: true });
	assert.equal(structured.content.length, 2);

	harness.turn();
	const plain = await harness.fire("tool_result", fatalWrite());
	assert.equal("structuredContent" in plain, false);
});

test("load problems are announced once at session start", async () => {
	useRule(["---", 'description: "broken"', "condition: '('", "---", ""].join("\n"), "broken.md");
	const harness = await start();
	assert.deepEqual(harness.warnings, ['ttsr: 1 rule problems: broken.md: condition "(" does not compile']);
});
