import { test } from "node:test";
import assert from "node:assert/strict";
import { FACTS } from "../core/facts.ts";
import { CASES as ADDED } from "./cases/added.ts";
import { CASES as CLOCK } from "./cases/clock.ts";
import { CASES as COMMANDS } from "./cases/commands.ts";
import { LEGACY_FACTS } from "./cases/legacy.ts";
import { CASES as OUTPUT } from "./cases/output.ts";
import { CASES as PATHS } from "./cases/paths.ts";
import { SEQUENCES } from "./cases/sequences.ts";
import { AGENT_CASES, PROMPT_CASES } from "./cases/text.ts";

// one file holds the whole check: node --test runs each test file in its own process
test("every fact is exercised by a case, a sequence, or the legacy tests", () => {
	const covered = new Set<string>([
		...LEGACY_FACTS,
		...[COMMANDS, OUTPUT, PATHS, ADDED, CLOCK, PROMPT_CASES, AGENT_CASES].flatMap((c) => Object.keys(c)),
		...SEQUENCES.flatMap((s) => s.expect),
	]);
	assert.deepEqual([...covered].sort(), [...FACTS].sort());
});
