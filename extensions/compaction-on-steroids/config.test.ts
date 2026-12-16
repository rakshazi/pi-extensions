import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";

import { BUNDLED_PROMPT_FILES, loadConfig, resolvePromptPath } from "./config.ts";

const NO_CUSTOM =
	"compaction-on-steroids: no custom prompts configured and no bundled prompts found; using Pi's built-in prompts.";

function makeDirs(): { root: string; agentDir: string; bundledDir: string } {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "compaction-on-steroids-"));
	const agentDir = path.join(root, "agent");
	const bundledDir = path.join(root, "bundled");
	fs.mkdirSync(agentDir);
	fs.mkdirSync(bundledDir);
	return { root, agentDir, bundledDir };
}

function writeFile(filePath: string, text: string): void {
	fs.mkdirSync(path.dirname(filePath), { recursive: true });
	fs.writeFileSync(filePath, text);
}

test("absent settings and absent sections warn once about missing prompts", (t) => {
	for (const settings of [undefined, null, "nope", {}, { compaction: {} }, { branchSummary: {} }]) {
		const { root, agentDir, bundledDir } = makeDirs();
		t.after(() => fs.rmSync(root, { recursive: true, force: true }));
		const config = loadConfig(settings, agentDir, bundledDir);
		assert.deepEqual(config.prompts, {});
		assert.equal(config.hasAnyPrompt, false);
		assert.equal(config.hasTakeover, false);
		assert.deepEqual(config.warnings, [NO_CUSTOM]);
	}
});

test("a configured initial file becomes the initial slot", (t) => {
	const { root, agentDir, bundledDir } = makeDirs();
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	const file = path.join(agentDir, "initial.md");
	writeFile(file, "CUSTOM INITIAL\n");

	const config = loadConfig({ compaction: { prompts: { initial: file } } }, agentDir, bundledDir);

	assert.deepEqual(config.prompts.initial, { text: "CUSTOM INITIAL\n", source: "configured", path: file });
	assert.equal(config.hasAnyPrompt, true);
	assert.equal(config.hasTakeover, true);
	assert.deepEqual(config.warnings, []);
});

test("a bundled initial file is used when no key is configured", (t) => {
	const { root, agentDir, bundledDir } = makeDirs();
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	const bundledPath = path.join(bundledDir, BUNDLED_PROMPT_FILES.initial);
	writeFile(bundledPath, "BUNDLED INITIAL");

	const config = loadConfig({ compaction: { prompts: {} } }, agentDir, bundledDir);

	assert.deepEqual(config.prompts.initial, { text: "BUNDLED INITIAL", source: "bundled", path: bundledPath });
	assert.equal(config.hasAnyPrompt, true);
	assert.equal(config.hasTakeover, true);
	assert.deepEqual(config.warnings, []);
});

test("a configured file wins over a bundled file of the same type", (t) => {
	const { root, agentDir, bundledDir } = makeDirs();
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	const configuredPath = path.join(agentDir, "initial.md");
	writeFile(configuredPath, "CONFIGURED");
	writeFile(path.join(bundledDir, BUNDLED_PROMPT_FILES.initial), "BUNDLED");

	const config = loadConfig({ compaction: { prompts: { initial: configuredPath } } }, agentDir, bundledDir);

	assert.equal(config.prompts.initial?.text, "CONFIGURED");
	assert.equal(config.prompts.initial?.source, "configured");
});

test("a configured missing file falls through to the bundled file", (t) => {
	const { root, agentDir, bundledDir } = makeDirs();
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	const missing = path.join(agentDir, "absent.md");
	writeFile(path.join(bundledDir, BUNDLED_PROMPT_FILES.initial), "BUNDLED");

	const config = loadConfig({ compaction: { prompts: { initial: missing } } }, agentDir, bundledDir);

	assert.equal(config.prompts.initial?.text, "BUNDLED");
	assert.equal(config.prompts.initial?.source, "bundled");
	assert.equal(config.warnings.length, 1);
	assert.match(config.warnings[0], /points at .*absent\.md, which cannot be read \(ENOENT\)/);
});

test("a configured missing file without a bundled file warns and leaves no slot", (t) => {
	const { root, agentDir, bundledDir } = makeDirs();
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	const missing = path.join(agentDir, "absent.md");

	const config = loadConfig({ compaction: { prompts: { initial: missing } } }, agentDir, bundledDir);

	assert.equal(config.prompts.initial, undefined);
	assert.equal(config.hasAnyPrompt, false);
	assert.deepEqual(config.warnings, [
		`compaction-on-steroids: "compaction.prompts.initial" points at ${missing}, which cannot be read (ENOENT); using the bundled file or Pi's built-in prompt.`,
		NO_CUSTOM,
	]);
});

test("a relative path resolves against the agent directory", (t) => {
	const { root, agentDir, bundledDir } = makeDirs();
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	writeFile(path.join(agentDir, "prompts", "initial.md"), "RELATIVE");

	const config = loadConfig({ compaction: { prompts: { initial: "prompts/initial.md" } } }, agentDir, bundledDir);

	assert.equal(config.prompts.initial?.text, "RELATIVE");
	assert.equal(config.prompts.initial?.path, path.join(agentDir, "prompts", "initial.md"));
	assert.equal(resolvePromptPath("~/x.md", agentDir), path.join(os.homedir(), "x.md"));
	assert.equal(resolvePromptPath("~", agentDir), os.homedir());
});

test("a leading ~/ expands against the home directory", (t) => {
	const { root, agentDir, bundledDir } = makeDirs();
	const home = path.join(root, "home");
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	const previousHome = process.env.HOME;
	process.env.HOME = home;
	t.after(() => {
		process.env.HOME = previousHome;
	});
	writeFile(path.join(home, "prompts", "initial.md"), "HOME RELATIVE");

	const config = loadConfig({ compaction: { prompts: { initial: "~/prompts/initial.md" } } }, agentDir, bundledDir);

	assert.equal(config.prompts.initial?.text, "HOME RELATIVE");
	assert.equal(config.prompts.initial?.path, path.join(home, "prompts", "initial.md"));
});

test("an empty configured file warns and falls through to the bundled file", (t) => {
	const { root, agentDir, bundledDir } = makeDirs();
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	const file = path.join(agentDir, "initial.md");
	writeFile(file, " \n\t\n");

	const config = loadConfig({ compaction: { prompts: { initial: file } } }, agentDir, bundledDir);

	assert.equal(config.prompts.initial, undefined);
	assert.equal(config.warnings.length, 2);
	assert.match(config.warnings[0], /which is empty/);
	assert.equal(config.warnings[1], NO_CUSTOM);
});

test("a non-string configured value warns and falls through to the bundled file", (t) => {
	const { root, agentDir, bundledDir } = makeDirs();
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	writeFile(path.join(bundledDir, BUNDLED_PROMPT_FILES.initial), "BUNDLED");

	const config = loadConfig({ compaction: { prompts: { initial: 42 } } }, agentDir, bundledDir);

	assert.equal(config.prompts.initial?.text, "BUNDLED");
	assert.deepEqual(config.warnings, [
		'compaction-on-steroids: "compaction.prompts.initial" must be a non-empty file path string; using the bundled file or Pi\'s built-in prompt.',
	]);
});

test("unknown keys warn once each", (t) => {
	const { root, agentDir, bundledDir } = makeDirs();
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));

	const config = loadConfig(
		{ compaction: { prompts: { bogus: "/tmp/x.md" } }, branchSummary: { prompts: { other: "/tmp/y.md" } } },
		agentDir,
		bundledDir,
	);

	assert.deepEqual(config.warnings, [
		'compaction-on-steroids: unknown key "compaction.prompts.bogus"; ignoring it.',
		'compaction-on-steroids: unknown key "branchSummary.prompts.other"; ignoring it.',
		NO_CUSTOM,
	]);
});

test("malformed sections warn and fall back to bundled and built-in prompts", (t) => {
	const cases: Array<[unknown, string]> = [
		[{ compaction: "nope" }, '"compaction" must be an object in settings.json; using bundled and built-in prompts.'],
		[
			{ compaction: { prompts: "nope" } },
			'"compaction.prompts" must be an object in settings.json; using bundled and built-in compaction prompts.',
		],
		[
			{ branchSummary: "nope" },
			'"branchSummary" must be an object in settings.json; using the bundled and built-in branch summary prompt.',
		],
		[
			{ branchSummary: { prompts: "nope" } },
			'"branchSummary.prompts" must be an object in settings.json; using the bundled and built-in branch summary prompt.',
		],
	];
	for (const [settings, expected] of cases) {
		const { root, agentDir, bundledDir } = makeDirs();
		t.after(() => fs.rmSync(root, { recursive: true, force: true }));
		const config = loadConfig(settings, agentDir, bundledDir);
		assert.ok(config.warnings.includes(`compaction-on-steroids: ${expected}`), JSON.stringify(config.warnings));
		assert.deepEqual(config.prompts, {});
	}
});

test("a bundled file that exists but cannot be read warns", (t) => {
	const { root, agentDir, bundledDir } = makeDirs();
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	const bundledPath = path.join(bundledDir, BUNDLED_PROMPT_FILES.initial);
	fs.mkdirSync(bundledPath);

	const config = loadConfig(undefined, agentDir, bundledDir);

	assert.equal(config.prompts.initial, undefined);
	assert.match(config.warnings[0], /bundled compaction-initial\.md at .* cannot be read \(EISDIR\)/);
	assert.equal(config.warnings[1], NO_CUSTOM);
});

test("an empty bundled file warns", (t) => {
	const { root, agentDir, bundledDir } = makeDirs();
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	writeFile(path.join(bundledDir, BUNDLED_PROMPT_FILES.initial), "   ");

	const config = loadConfig(undefined, agentDir, bundledDir);

	assert.equal(config.prompts.initial, undefined);
	assert.match(config.warnings[0], /bundled compaction-initial\.md at .* is empty/);
	assert.equal(config.warnings[1], NO_CUSTOM);
});

test("compaction.model and thinkingLevel are parsed when valid", (t) => {
	const { root, agentDir, bundledDir } = makeDirs();
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));

	const config = loadConfig(
		{ compaction: { model: " llama-swap/lfm3-1.7b ", thinkingLevel: "off" } },
		agentDir,
		bundledDir,
	);

	assert.deepEqual(config.model, { model: "llama-swap/lfm3-1.7b", thinkingLevel: "off" });
	assert.equal(config.hasTakeover, true);
	assert.deepEqual(config.warnings, [NO_CUSTOM]);
});

test("invalid compaction.model values warn", (t) => {
	for (const model of ["", "   ", "noslash", "/model", "provider/"]) {
		const { root, agentDir, bundledDir } = makeDirs();
		t.after(() => fs.rmSync(root, { recursive: true, force: true }));
		const config = loadConfig({ compaction: { model } }, agentDir, bundledDir);
		assert.deepEqual(config.model, {});
		assert.ok(
			config.warnings.includes(
				'compaction-on-steroids: "compaction.model" must be a non-empty "provider/model" string; using Pi\'s active model.',
			),
			JSON.stringify(config.warnings),
		);
	}
});

test("an invalid thinking level warns and leaves the level unset", (t) => {
	const { root, agentDir, bundledDir } = makeDirs();
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));

	const config = loadConfig({ compaction: { model: "a/b", thinkingLevel: "loud" } }, agentDir, bundledDir);

	assert.deepEqual(config.model, { model: "a/b" });
	assert.ok(
		config.warnings.includes(
			'compaction-on-steroids: "compaction.thinkingLevel" must be one of off, minimal, low, medium, high, xhigh, max; ignoring it.',
		),
		JSON.stringify(config.warnings),
	);
	assert.equal(config.hasTakeover, true);
});

test("the old compactionModel key produces a migration warning", (t) => {
	const { root, agentDir, bundledDir } = makeDirs();
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));

	const config = loadConfig(
		{ compactionModel: { model: "llama-swap/lfm3-1.7b", thinkingLevel: "off" } },
		agentDir,
		bundledDir,
	);

	assert.deepEqual(config.model, {});
	assert.equal(config.hasTakeover, false);
	assert.deepEqual(config.warnings, [
		'compaction-on-steroids: "compactionModel" is ignored; move model and thinkingLevel under "compaction".',
		NO_CUSTOM,
	]);
});

test("hasTakeover is true when only system is set", (t) => {
	const { root, agentDir, bundledDir } = makeDirs();
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	writeFile(path.join(bundledDir, BUNDLED_PROMPT_FILES.system), "SYSTEM");

	const config = loadConfig(undefined, agentDir, bundledDir);

	assert.equal(config.prompts.system?.text, "SYSTEM");
	assert.equal(config.hasAnyPrompt, true);
	assert.equal(config.hasTakeover, true);
	assert.deepEqual(config.warnings, []);
});

test("hasTakeover is false when only branchSummary is set", (t) => {
	const { root, agentDir, bundledDir } = makeDirs();
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	writeFile(path.join(bundledDir, BUNDLED_PROMPT_FILES.branchSummary), "BRANCH");

	const config = loadConfig({ branchSummary: { prompts: {} } }, agentDir, bundledDir);

	assert.equal(config.prompts.branchSummary?.text, "BRANCH");
	assert.equal(config.hasAnyPrompt, true);
	assert.equal(config.hasTakeover, false);
	assert.deepEqual(config.warnings, []);
});

function maskConfig(settings: unknown) {
	const { root, agentDir, bundledDir } = makeDirs();
	const config = loadConfig(settings, agentDir, bundledDir);
	fs.rmSync(root, { recursive: true, force: true });
	return config;
}

test("masking defaults to on when the block is absent", () => {
	const config = maskConfig({});
	assert.equal(config.mask.enabled, true);
	assert.equal(config.mask.headChars, 300);
	assert.equal(config.mask.keepUnderChars, 500);
	assert.deepEqual(config.mask.keepTools, ["Agent", "get_subagent_result", "ask_user_question", "web_fetch"]);
});

test("mask false turns masking off and still counts as a takeover", () => {
	const config = maskConfig({ compaction: { mask: false } });
	assert.equal(config.mask.enabled, false);
	assert.equal(config.hasTakeover, true);
});

test("mask true keeps the defaults", () => {
	const config = maskConfig({ compaction: { mask: true } });
	assert.equal(config.mask.enabled, true);
	assert.equal(config.mask.headChars, 300);
});

test("mask numbers are read from settings", () => {
	const config = maskConfig({ compaction: { mask: { headChars: 800, keepUnderChars: 1200 } } });
	assert.equal(config.mask.headChars, 800);
	assert.equal(config.mask.keepUnderChars, 1200);
	assert.equal(config.warnings.some((w) => w.includes("compaction.mask")), false);
});

test("alwaysKeepTools adds to the protected list", () => {
	const config = maskConfig({ compaction: { mask: { alwaysKeepTools: ["mcp_read", "Agent", "  "] } } });
	assert.deepEqual(config.mask.keepTools, [
		"Agent",
		"get_subagent_result",
		"ask_user_question",
		"web_fetch",
		"mcp_read",
	]);
});

test("a mask block alone triggers takeover", () => {
	const config = maskConfig({ compaction: { mask: {} } });
	assert.equal(config.hasTakeover, true);
	assert.equal(config.hasAnyPrompt, false);
});

test("bad mask values warn and fall back", () => {
	const config = maskConfig({ compaction: { mask: { enabled: "yes", headChars: -5, keepUnderChars: 300, alwaysKeepTools: "nope", extra: 1 } } });
	assert.equal(config.mask.enabled, true);
	assert.equal(config.mask.headChars, 300);
	assert.equal(config.mask.keepUnderChars, 300);
	assert.deepEqual(config.mask.keepTools, ["Agent", "get_subagent_result", "ask_user_question", "web_fetch"]);
	assert.ok(config.warnings.some((w) => w.includes('"compaction.mask.enabled"')));
	assert.ok(config.warnings.some((w) => w.includes('"compaction.mask.headChars"')));
	assert.ok(config.warnings.some((w) => w.includes('"compaction.mask.alwaysKeepTools"')));
	assert.ok(config.warnings.some((w) => w.includes("unknown key \"compaction.mask.extra\"")));
});

test("headChars at or above keepUnderChars warns", () => {
	const config = maskConfig({ compaction: { mask: { headChars: 600, keepUnderChars: 600 } } });
	assert.ok(config.warnings.some((w) => w.includes("results stay whole")));
});

test("a non-object mask block warns and keeps the defaults", () => {
	const config = maskConfig({ compaction: { mask: "on" } });
	assert.equal(config.mask.enabled, true);
	assert.equal(config.mask.headChars, 300);
	assert.ok(config.warnings.some((w) => w.includes('"compaction.mask" must be an object or false')));
});

test("absent notes config leaves context notes off with no warning", (t) => {
	const { root, agentDir, bundledDir } = makeDirs();
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	for (const settings of [undefined, {}, { compaction: {} }]) {
		const config = loadConfig(settings, agentDir, bundledDir);
		assert.deepEqual(config.notes, {});
		assert.equal(config.warnings.some((warning) => warning.includes("compaction.notes")), false);
	}
});

test("valid notes thresholds are accepted without takeover", (t) => {
	const { root, agentDir, bundledDir } = makeDirs();
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	for (const thresholdPercent of [1, 40, 99]) {
		const config = loadConfig({ compaction: { notes: { thresholdPercent } } }, agentDir, bundledDir);
		assert.deepEqual(config.notes, { thresholdPercent });
		assert.equal(config.hasTakeover, false);
		assert.deepEqual(config.warnings, [NO_CUSTOM]);
	}
});

test("invalid notes settings warn and keep context notes off", (t) => {
	const objectWarning = 'compaction-on-steroids: "compaction.notes" must be an object; context notes stay off.';
	const missingWarning =
		'compaction-on-steroids: "compaction.notes.thresholdPercent" is required to enable context notes; context notes stay off.';
	const rangeWarning =
		'compaction-on-steroids: "compaction.notes.thresholdPercent" must be an integer from 1 to 99; context notes stay off.';
	const unknownWarning = 'compaction-on-steroids: unknown key "compaction.notes.bogus"; ignoring it.';
	const cases: Array<[unknown, string[]]> = [
		[{ compaction: { notes: "on" } }, [objectWarning, NO_CUSTOM]],
		[{ compaction: { notes: [] } }, [objectWarning, NO_CUSTOM]],
		[{ compaction: { notes: {} } }, [missingWarning, NO_CUSTOM]],
		[{ compaction: { notes: { bogus: true } } }, [unknownWarning, missingWarning, NO_CUSTOM]],
		[{ compaction: { notes: { thresholdPercent: 0 } } }, [rangeWarning, NO_CUSTOM]],
		[{ compaction: { notes: { thresholdPercent: 100 } } }, [rangeWarning, NO_CUSTOM]],
		[{ compaction: { notes: { thresholdPercent: 40.5 } } }, [rangeWarning, NO_CUSTOM]],
		[{ compaction: { notes: { thresholdPercent: "40" } } }, [rangeWarning, NO_CUSTOM]],
	];
	for (const [settings, expected] of cases) {
		const { root, agentDir, bundledDir } = makeDirs();
		t.after(() => fs.rmSync(root, { recursive: true, force: true }));
		const config = loadConfig(settings, agentDir, bundledDir);
		assert.deepEqual(config.notes, {});
		assert.deepEqual(config.warnings, expected);
	}
});

test("unknown keys under compaction.notes warn and valid thresholds still apply", (t) => {
	const { root, agentDir, bundledDir } = makeDirs();
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	const config = loadConfig(
		{ compaction: { notes: { thresholdPercent: 40, bogus: true, other: 1 } } },
		agentDir,
		bundledDir,
	);
	assert.deepEqual(config.notes, { thresholdPercent: 40 });
	assert.deepEqual(config.warnings, [
		'compaction-on-steroids: unknown key "compaction.notes.bogus"; ignoring it.',
		'compaction-on-steroids: unknown key "compaction.notes.other"; ignoring it.',
		NO_CUSTOM,
	]);
});
