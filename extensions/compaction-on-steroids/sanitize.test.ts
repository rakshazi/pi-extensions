import assert from "node:assert/strict";
import { test } from "node:test";

import {
	CHECKPOINT_MAX_TOKENS,
	sanitizeCheckpoint,
	sanitizeTurnPrefix,
	TURN_PREFIX_LABEL,
	TURN_PREFIX_MAX_TOKENS,
} from "./sanitize.ts";

const CHECKPOINT = `## Objective
- Build the PoC.

## Current state
- Project at \`/tmp/demo\`.

## Decisions that bind
- Use the local model.

## Open work
- Wire the CLI.

## Traps
- Reddit blocks IPs.

## Anchors
- \`/tmp/demo\`.

## Handoff
- Run \`node src/cli.ts https://example.com\`.`;

test("heading levels are normalized to exactly two hashes", () => {
	const result = sanitizeCheckpoint(CHECKPOINT.replace(/^## /gm, "### ## "));
	assert.equal(result.complete, true);
	assert.match(result.text, /^## Objective/m);
	assert.doesNotMatch(result.text, /### ##/);
});

test("a second draft is dropped and the first section wins", () => {
	const result = sanitizeCheckpoint(`${CHECKPOINT}\n\n## Objective\n- Second draft.\n\n## Handoff\n- Second handoff.`);
	assert.equal(result.sections, 7);
	assert.match(result.text, /- Build the PoC\./);
	assert.doesNotMatch(result.text, /Second draft/);
	assert.doesNotMatch(result.text, /Second handoff/);
});

test("a thought wrapper around the checkpoint is unwrapped", () => {
	const wrapped = `<tool_call>\n<function=begin_generate>\n<parameter=thought>\n${CHECKPOINT}\n</parameter>\n</function>\n</tool_call>`;
	const result = sanitizeCheckpoint(wrapped);
	assert.equal(result.complete, true);
	assert.equal(result.text.startsWith("## Objective"), true);
	assert.doesNotMatch(result.text, /tool_call|parameter|function=/);
});

test("real tool calls without a checkpoint are rejected", () => {
	const result = sanitizeCheckpoint(
		'<tool_call>\n<function=grep>\n<parameter=path>\n/tmp/demo\n</parameter>\n</function>\n</tool_call>',
	);
	assert.equal(result.complete, false);
	assert.equal(result.text, "");
});

test("off-schema sections and trailing meta text are dropped", () => {
	const raw = `${CHECKPOINT}\n\n## Notes\n- A note.\n\nNow output the checkpoint exactly as required.`;
	const result = sanitizeCheckpoint(raw);
	assert.doesNotMatch(result.text, /Notes|A note|Now output/);
	assert.equal(result.dropped.includes("Notes"), true);
});

test("section caps and the handoff cap are enforced", () => {
	const head = CHECKPOINT.split("## Anchors")[0];
	const anchors = Array.from({ length: 12 }, (_, index) => `- \`/tmp/file-${index}.ts\``).join("\n");
	const handoffs = Array.from({ length: 5 }, (_, index) => `- Handoff ${index + 1}.`).join("\n");
	const raw = `${head}## Anchors\n${anchors}\n\n## Handoff\n${handoffs}`;
	const result = sanitizeCheckpoint(raw);
	const handoffBody = result.text.split("## Handoff")[1] ?? "";
	assert.equal(handoffBody.split("\n").filter((line) => line.startsWith("- ")).length, 1);
	const anchorsBody = result.text.split("## Anchors")[1]?.split("## Handoff")[0] ?? "";
	assert.equal(anchorsBody.split("\n").filter((line) => line.startsWith("- ")).length, 8);
});

test("a prose handoff becomes one bullet with its command", () => {
	const head = CHECKPOINT.split("## Handoff")[0];
	const raw = [head + "## Handoff", "Run the following to finish:", "```bash", "cd /tmp/demo && node src/cli.ts https://example.com", "```"].join("\n");
	const result = sanitizeCheckpoint(raw);
	assert.equal(result.complete, true);
	const handoff = result.text.split("## Handoff")[1] ?? "";
	assert.match(handoff, /Run the following to finish: cd \/tmp\/demo/);
});

test("the turn prefix keeps bullets, drops report headings and caps at eight", () => {
	const bullets = Array.from({ length: 10 }, (_, index) => `- Fact ${index + 1}.`).join("\n");
	const raw = `## Report\n\n\`\`\`markdown\n# Title\n${bullets}\n\`\`\``;
	const result = sanitizeTurnPrefix(raw);
	assert.equal(result.complete, true);
	assert.equal(result.bullets, 8);
	assert.equal(result.text.startsWith(TURN_PREFIX_LABEL), true);
	assert.doesNotMatch(result.text, /## Report|# Title/);
});

test("a repeated label is cut and the label itself is not a bullet", () => {
	const raw = `${TURN_PREFIX_LABEL}\n\n- One.\n\n- Two.\n\n- Three.\n\nSome text.Newest facts (these override the checkpoint above):\n- Four.`;
	const result = sanitizeTurnPrefix(raw);
	assert.equal(result.bullets, 3);
	assert.doesNotMatch(result.text, /Some text/);
	assert.equal(result.text.match(/Newest facts/g)?.length, 1);
});

test("prompt instructions are not turn-prefix bullets", () => {
	const raw = `${TURN_PREFIX_LABEL}\n
- Completed the batch.
- Tests pass.
- The user asked for the final report.
- The last line is a bullet naming the artifact.
- Do not copy a report.
- No heading.`;
	const result = sanitizeTurnPrefix(raw);
	assert.equal(result.bullets, 3);
	assert.doesNotMatch(result.text, /last line|Do not copy|No heading/);
});

test("a prefix without bullets is incomplete", () => {
	const result = sanitizeTurnPrefix("## Report\nNo bullet lines here.");
	assert.equal(result.complete, false);
	assert.equal(result.text, "");
});

test("the generation caps are separate for checkpoints and prefixes", () => {
	assert.equal(CHECKPOINT_MAX_TOKENS, 4000);
	assert.equal(TURN_PREFIX_MAX_TOKENS, 1800);
});

test("a checkpoint wrapped in tool-call parameters is rebuilt from the parameters", () => {
	const raw = `<tool_call>
<function=derive>
<parameter=objective>
Build the PoC.
</parameter>
<parameter=current_state>
- Project at \`/tmp/demo\`.
</parameter>
<parameter=decisions_bind>
- Use the local model.
</parameter>
<parameter=open_work>
- Wire the CLI.
</parameter>
<parameter=traps>
- Reddit blocks IPs.
</parameter>
<parameter=anchors>
- \`/tmp/demo\`.
</parameter>
<parameter=handoff>
- Run the CLI.
</parameter>
</function>
</tool_call>`;
	const result = sanitizeCheckpoint(raw);
	assert.equal(result.complete, true);
	assert.equal(result.sections, 7);
	assert.match(result.text, /^## Objective/);
	assert.match(result.text, /## Handoff\n- Run the CLI\./);
});

test("bold and colon headings are accepted", () => {
	const raw = `**Objective**
- Build the PoC.

Current state:
- Project at \`/tmp/demo\`.

**Decisions that bind**
- Use the local model.

Open work:
- Wire the CLI.

**Traps**
- Reddit blocks IPs.

**Anchors**
- \`/tmp/demo\`.

**Handoff**
- Run the CLI.`;
	const result = sanitizeCheckpoint(raw);
	assert.equal(result.complete, true);
	assert.equal(result.sections, 7);
});

test("flat label bullets become headings and keep their content", () => {
	const raw = `- Objective: Build the local CLI.
- Current state: The project is at \`/tmp/demo\`.
- Last edit tool call wrote \`src/cli.ts\`.
- Config patched in \`index.ts\`.
- Decisions that bind: Use the local model.
- Open work: Wire the CLI.
- Traps: Reddit blocks IPs.
- Anchors: /tmp/demo, /tmp/lab, lfm3-1.7b.
- Handoff: Run \`node src/cli.ts\`.`;
	const result = sanitizeCheckpoint(raw);
	assert.equal(result.complete, true);
	assert.equal(result.sections, 7);
	assert.match(result.text, /## Objective\n- Build the local CLI\./);
	assert.match(result.text, /## Current state\n- The project is at[\s\S]*- Last edit tool call wrote[\s\S]*- Config patched/);
	assert.match(result.text, /## Anchors\n- \/tmp\/demo, \/tmp\/lab, lfm3-1\.7b\./);
	assert.match(result.text, /## Handoff\n- Run \`node src\/cli\.ts\`\./);
});

test("bullet-prefixed hash headings are accepted", () => {
	const raw = CHECKPOINT.replace(/^## (.+)$/gm, "- ## $1");
	const result = sanitizeCheckpoint(raw);
	assert.equal(result.complete, true);
	assert.equal(result.sections, 7);
	assert.match(result.text, /^## Objective\n- Build the PoC\./);
});

test("bare bullet labels are accepted as headings", () => {
	const raw = CHECKPOINT.replace(/^## (.+)$/gm, "- $1");
	const result = sanitizeCheckpoint(raw);
	assert.equal(result.complete, true);
	assert.equal(result.sections, 7);
	assert.match(result.text, /^## Objective\n- Build the PoC\./);
});

test("bullet-hash labels with inline content are accepted", () => {
	const raw = `- ## Objective: Build the PoC.
- ## Current state: Project at \`/tmp/demo\`.
- ## Decisions that bind: Use the local model.
- ## Open work: Wire the CLI.
- ## Traps: Reddit blocks IPs.
- ## Anchors: \`/tmp/demo\`, \`lfm3-1.7b\`.
- ## Handoff: Run the CLI.`;
	const result = sanitizeCheckpoint(raw);
	assert.equal(result.complete, true);
	assert.equal(result.sections, 7);
	assert.match(result.text, /^## Objective\n- Build the PoC\./);
	assert.match(result.text, /## Anchors\n- \`\/tmp\/demo\`, \`lfm3-1\.7b\`\./);
	assert.match(result.text, /## Handoff\n- Run the CLI\./);
});

test("a labeled Handoff bullet does not cut the Handoff section", () => {
	const raw = CHECKPOINT.replace("## Handoff\n- Run `node src/cli.ts https://example.com`.", "## Handoff\n- Next action: run `node src/cli.ts https://example.com`.");
	const result = sanitizeCheckpoint(raw);
	assert.equal(result.complete, true);
	assert.match(result.text, /## Handoff\n- Next action: run `node src\/cli\.ts https:\/\/example\.com`\./);
});

test("a Handoff label bullet before any heading still becomes the section", () => {
	const raw = CHECKPOINT.replace(/^## (.+)$/gm, "- $1");
	const result = sanitizeCheckpoint(raw);
	assert.equal(result.complete, true);
	assert.match(result.text, /^## Handoff\n- Run `node src\/cli\.ts https:\/\/example\.com`\./m);
});

test("an anchors paragraph survives as one bullet", () => {
	const raw = `${CHECKPOINT.replace("## Anchors\n- `/tmp/demo`.", "## Anchors\nProject at `/tmp/demo`, server at `http://127.0.0.1:8899`.")}`;
	const result = sanitizeCheckpoint(raw);
	assert.equal(result.complete, true);
	assert.match(result.text, /## Anchors\n- Project at/);
});

test("a section with no usable content does not count as complete", () => {
	const raw = `${CHECKPOINT.replace("## Anchors\n- `/tmp/demo`.", "## Anchors\n| table | only |")}`;
	const result = sanitizeCheckpoint(raw);
	assert.equal(result.complete, false);
	assert.equal(result.sections, 6);
});
