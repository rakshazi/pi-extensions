import assert from "node:assert/strict";
import { test } from "node:test";

import type { PromptSlot, ThinkingLevel } from "./config.ts";
import { DEFAULT_MASK_SETTINGS } from "./mask.ts";
import type { PreparationLike } from "./runner.ts";
import { type CompactFn, type RunCompactionInput, runCustomCompaction } from "./runner.ts";

const SLOT: PromptSlot = { text: "CUSTOM", source: "bundled", path: "/tmp/custom.md" };
const OTHER_SLOT: PromptSlot = { text: "UPDATE CUSTOM", source: "bundled", path: "/tmp/update.md" };
const INITIAL = "<conversation>\nuser: hi\n</conversation>\n\nBUILT-IN INITIAL PROMPT";
const UPDATE = "<conversation>\nuser: hi\n</conversation>\n\n<previous-summary>\nold summary\n</previous-summary>\n\nBUILT-IN UPDATE PROMPT";
const FOCUS = "FOCUS";
const RESULT = { summary: "ok", firstKeptEntryId: "entry-1", tokensBefore: 100 };

interface CompactArgs {
	preparation?: PreparationLike;
	model?: unknown;
	apiKey?: string;
	headers?: Record<string, string>;
	customInstructions?: string;
	signal?: AbortSignal;
	thinkingLevel?: ThinkingLevel;
	env?: Record<string, string>;
	retry?: unknown;
}

function contextText(value: unknown): string | undefined {
	if (typeof value !== "object" || value === null || !("messages" in value)) return undefined;
	const messages = value.messages;
	if (!Array.isArray(messages) || messages.length === 0) return undefined;
	const message = messages[messages.length - 1];
	if (typeof message !== "object" || message === null || !("content" in message)) return undefined;
	if (typeof message.content === "string") return message.content;
	if (!Array.isArray(message.content)) return undefined;
	for (let i = message.content.length - 1; i >= 0; i--) {
		const block = message.content[i];
		if (typeof block !== "object" || block === null) continue;
		if (!("type" in block) || !("text" in block)) continue;
		if (block.type === "text" && typeof block.text === "string") return block.text;
	}
	return undefined;
}

function baseInput(overrides: Partial<RunCompactionInput>): RunCompactionInput {
	return {
		preparation: {},
		customInstructions: "FOCUS INSTRUCTIONS",
		signal: new AbortController().signal,
		model: { provider: "test", id: "model" },
		auth: { apiKey: "key", headers: { "x-test": "1" }, env: { TOKEN: "env" } },
		thinkingLevel: "low",
		retry: { enabled: true },
		prompts: { initial: SLOT },
		mask: { ...DEFAULT_MASK_SETTINGS, enabled: false },
		compactFn: async () => RESULT,
		streamSimple: () => "streamed",
		warn: () => {},
		...overrides,
	};
}

test("the custom prompt replaces the built-in instruction before the model call", async () => {
	let args: CompactArgs = {};
	let streamed: unknown;
	const compactFn: CompactFn = async (
		preparation,
		model,
		apiKey,
		headers,
		customInstructions,
		signal,
		thinkingLevel,
		streamFn,
		env,
		retry,
	) => {
		args = { preparation, model, apiKey, headers, customInstructions, signal, thinkingLevel, env, retry };
		await streamFn?.(model, { messages: [{ role: "user", content: [{ type: "text", text: INITIAL }] }] }, { maxTokens: 5 });
		return RESULT;
	};
	const warnings: string[] = [];
	const input = baseInput({
		compactFn,
		streamSimple: (_model, context) => {
			streamed = context;
			return "streamed";
		},
		warn: (message) => warnings.push(message),
	});

	const result = await runCustomCompaction(input);

	assert.deepEqual(result, RESULT);
	assert.equal(args.apiKey, "key");
	assert.deepEqual(args.headers, { "x-test": "1" });
	assert.deepEqual(args.env, { TOKEN: "env" });
	assert.deepEqual(args.retry, { enabled: true });
	assert.equal(args.thinkingLevel, "low");
	assert.deepEqual(args.model, { provider: "test", id: "model" });
	assert.equal(args.customInstructions, "FOCUS INSTRUCTIONS");
	assert.equal(args.preparation, input.preparation);
	assert.equal(args.signal, input.signal);
	const text = contextText(streamed);
	assert.ok(text?.endsWith("\n\nCUSTOM"), text);
	assert.equal(text?.includes("BUILT-IN INITIAL PROMPT"), false);
	assert.deepEqual(warnings, []);
});

test("a previous summary selects the update prompt", async () => {
	let streamed: unknown;
	const compactFn: CompactFn = async (_preparation, model, _apiKey, _headers, _custom, _signal, _level, streamFn) => {
		await streamFn?.(model, { messages: [{ role: "user", content: [{ type: "text", text: UPDATE }] }] }, {});
		return RESULT;
	};
	const input = baseInput({
		preparation: { previousSummary: "old summary" },
		prompts: { update: OTHER_SLOT },
		compactFn,
		streamSimple: (_model, context) => {
			streamed = context;
			return "streamed";
		},
	});

	await runCustomCompaction(input);

	const text = contextText(streamed);
	assert.ok(text?.endsWith("\n\nUPDATE CUSTOM"), text);
	assert.equal(text?.includes("BUILT-IN UPDATE PROMPT"), false);
});

test("additional focus follows the custom prompt", async () => {
	let streamed: unknown;
	const compactFn: CompactFn = async (_preparation, model, _apiKey, _headers, _custom, _signal, _level, streamFn) => {
		await streamFn?.(
			model,
			{ messages: [{ role: "user", content: [{ type: "text", text: `${INITIAL}\n\nAdditional focus: ${FOCUS}` }] }] },
			{},
		);
		return RESULT;
	};
	const input = baseInput({
		compactFn,
		streamSimple: (_model, context) => {
			streamed = context;
			return "streamed";
		},
	});

	await runCustomCompaction(input);

	assert.ok(contextText(streamed)?.endsWith(`CUSTOM\n\nAdditional focus: ${FOCUS}`), contextText(streamed));
});

test("a block without additional focus gains no marker", async () => {
	let streamed: unknown;
	const compactFn: CompactFn = async (_preparation, model, _apiKey, _headers, _custom, _signal, _level, streamFn) => {
		await streamFn?.(model, { messages: [{ role: "user", content: [{ type: "text", text: INITIAL }] }] }, {});
		return RESULT;
	};
	const input = baseInput({
		compactFn,
		streamSimple: (_model, context) => {
			streamed = context;
			return "streamed";
		},
	});

	await runCustomCompaction(input);

	assert.equal(contextText(streamed)?.includes("Additional focus"), false);
});

test("a thrown compaction returns undefined and warns", async () => {
	const warnings: string[] = [];
	const input = baseInput({
		compactFn: async () => {
			throw new Error("boom");
		},
		warn: (message) => warnings.push(message),
	});

	const result = await runCustomCompaction(input);

	assert.equal(result, undefined);
	assert.deepEqual(warnings, [
		"compaction-on-steroids: custom compaction failed (boom); using Pi's built-in compaction.",
	]);
});

test("an aborted signal returns undefined without a warning", async () => {
	const controller = new AbortController();
	controller.abort();
	const warnings: string[] = [];
	let called = false;
	const input = baseInput({
		signal: controller.signal,
		compactFn: async () => {
			called = true;
			return RESULT;
		},
		warn: (message) => warnings.push(message),
	});

	const result = await runCustomCompaction(input);

	assert.equal(result, undefined);
	assert.equal(called, false);
	assert.deepEqual(warnings, []);
});

test("a missing wrapper leaves the instruction alone and warns once", async () => {
	const text = "<conversation>\nuser: hi\n";
	let streamed: unknown;
	const warnings: string[] = [];
	const compactFn: CompactFn = async (_preparation, model, _apiKey, _headers, _custom, _signal, _level, streamFn) => {
		await streamFn?.(model, { messages: [{ role: "user", content: [{ type: "text", text }] }] }, {});
		return RESULT;
	};
	const input = baseInput({
		compactFn,
		streamSimple: (_model, context) => {
			streamed = context;
			return "streamed";
		},
		warn: (message) => warnings.push(message),
	});

	const result = await runCustomCompaction(input);

	assert.deepEqual(result, RESULT);
	assert.equal(contextText(streamed), text);
	assert.deepEqual(warnings, [
		"compaction-on-steroids: could not find the conversation wrapper in the summarization request; using Pi's built-in prompt for this call.",
	]);
});

const SCHEMA_PROMPT = `## Objective
## Current state
## Decisions that bind
## Open work
## Traps
## Anchors
## Handoff`;
const PREFIX_PROMPT = "Newest facts (these override the checkpoint above):";
const PREFIX = `# Conversation\nuser: hi\n\n# Instructions\n${PREFIX_PROMPT}`;
const GOOD = `## Objective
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

function reply(text: string, stopReason = "stop") {
	return {
		result: async () => ({ content: [{ type: "text", text }], stopReason }),
	};
}

function captureText(stream: unknown): Promise<string> {
	return (stream as { result: () => Promise<{ content: Array<{ text: string }> }> }).result().then(
		(message) => message.content[0]?.text ?? "",
	);
}

test("a messy checkpoint draft is normalized before the summary is stored", async () => {
	let seen = "";
	const input = baseInput({
		prompts: { initial: { text: SCHEMA_PROMPT, source: "bundled", path: "/tmp/schema.md" } },
		compactFn: async (_preparation, model, _apiKey, _headers, _custom, _signal, _level, streamFn) => {
			const stream = await streamFn?.(
				model,
				{ messages: [{ role: "user", content: [{ type: "text", text: INITIAL }] }] },
				{},
			);
			seen = await captureText(stream);
			return RESULT;
		},
		streamSimple: () => reply(GOOD.replace(/^## /gm, "### ## ")),
	});

	await runCustomCompaction(input);

	assert.match(seen, /^## Objective/m);
	assert.doesNotMatch(seen, /### ##/);
});

test("an incomplete draft is retried once and the complete draft is used", async () => {
	let calls = 0;
	let seen = "";
	const input = baseInput({
		prompts: { initial: { text: SCHEMA_PROMPT, source: "bundled", path: "/tmp/schema.md" } },
		compactFn: async (_preparation, model, _apiKey, _headers, _custom, _signal, _level, streamFn) => {
			const stream = await streamFn?.(
				model,
				{ messages: [{ role: "user", content: [{ type: "text", text: INITIAL }] }] },
				{},
			);
			seen = await captureText(stream);
			return RESULT;
		},
		streamSimple: () => {
			calls += 1;
			return calls === 1 ? reply("no schema here") : reply(GOOD);
		},
	});

	await runCustomCompaction(input);

	assert.equal(calls, 2);
	assert.match(seen, /^## Objective/);
});

test("a draft with no checkpoint sections falls back to Pi's compaction", async () => {
	const warnings: string[] = [];
	const input = baseInput({
		prompts: { initial: { text: SCHEMA_PROMPT, source: "bundled", path: "/tmp/schema.md" } },
		warn: (message) => warnings.push(message),
		compactFn: async (_preparation, model, _apiKey, _headers, _custom, _signal, _level, streamFn) => {
			const stream = await streamFn?.(
				model,
				{ messages: [{ role: "user", content: [{ type: "text", text: INITIAL }] }] },
				{},
			);
			await captureText(stream);
			return RESULT;
		},
		streamSimple: () =>
			reply('<tool_call>\n<function=grep>\n<parameter=path>\n/tmp/demo\n</parameter>\n</function>\n</tool_call>'),
	});

	const result = await runCustomCompaction(input);

	assert.equal(result, undefined);
	assert.match(warnings[0] ?? "", /no checkpoint sections in the model output/);
});

test("generation is capped for checkpoints and for turn prefixes", async () => {
	const caps: number[] = [];
	const input = baseInput({
		prompts: {
			initial: { text: SCHEMA_PROMPT, source: "bundled", path: "/tmp/schema.md" },
			turnPrefix: { text: PREFIX_PROMPT, source: "bundled", path: "/tmp/prefix.md" },
		},
		compactFn: async (_preparation, model, _apiKey, _headers, _custom, _signal, _level, streamFn) => {
			await streamFn?.(model, { messages: [{ role: "user", content: [{ type: "text", text: INITIAL }] }] }, {});
			await streamFn?.(model, { messages: [{ role: "user", content: [{ type: "text", text: PREFIX }] }] }, {});
			return RESULT;
		},
		streamSimple: (_model, _context, options) => {
			caps.push((options as { maxTokens?: number }).maxTokens ?? -1);
			return reply(GOOD);
		},
	});

	await runCustomCompaction(input);

	assert.deepEqual(caps, [4000, 1800]);
});

test("a custom prompt without the checkpoint schema is left alone", async () => {
	let seen = "";
	const input = baseInput({
		prompts: { initial: SLOT },
		compactFn: async (_preparation, model, _apiKey, _headers, _custom, _signal, _level, streamFn) => {
			const stream = await streamFn?.(
				model,
				{ messages: [{ role: "user", content: [{ type: "text", text: INITIAL }] }] },
				{},
			);
			seen = await captureText(stream);
			return RESULT;
		},
		streamSimple: () => reply("my own format\n- one fact"),
	});

	await runCustomCompaction(input);

	assert.equal(seen, "my own format\n- one fact");
});

test("a split turn with no history before the cut is summarized as one checkpoint", async () => {
	const turnPrefix = [{ role: "user", content: "the whole turn" }];
	let seen: PreparationLike | undefined;
	let streamed: unknown;
	const input = baseInput({
		preparation: { isSplitTurn: true, messagesToSummarize: [], turnPrefixMessages: turnPrefix },
		prompts: { initial: { text: SCHEMA_PROMPT, source: "bundled", path: "/tmp/schema.md" } },
		compactFn: async (preparation, model, _apiKey, _headers, _custom, _signal, _level, streamFn) => {
			seen = preparation;
			await streamFn?.(model, { messages: [{ role: "user", content: [{ type: "text", text: INITIAL }] }] }, {});
			return RESULT;
		},
		streamSimple: (_model, context) => {
			streamed = context;
			return reply(GOOD);
		},
	});

	await runCustomCompaction(input);

	const prepared = seen as PreparationLike & {
		isSplitTurn?: boolean;
		messagesToSummarize?: unknown[];
		turnPrefixMessages?: unknown[];
	};
	assert.equal(prepared.isSplitTurn, false);
	assert.deepEqual(prepared.messagesToSummarize, turnPrefix);
	assert.deepEqual(prepared.turnPrefixMessages, []);
	assert.ok(contextText(streamed)?.endsWith(`\n\n${SCHEMA_PROMPT}`), contextText(streamed));
});

test("a split turn with history keeps the turn prefix separate", async () => {
	const preparation = {
		isSplitTurn: true,
		messagesToSummarize: [{ role: "user", content: "older turn" }],
		turnPrefixMessages: [{ role: "user", content: "current turn" }],
	};
	let seen: PreparationLike | undefined;
	const input = baseInput({
		preparation,
		compactFn: async (next) => {
			seen = next;
			return RESULT;
		},
	});

	await runCustomCompaction(input);

	assert.equal(seen, preparation);
});

interface SyntheticPreparation extends PreparationLike {
	messagesToSummarize?: Array<{ content?: Array<{ type?: string; text?: string }> }>;
}

const LONG_MESSAGES = Array.from({ length: 4 }, (_, index) => ({
	role: "user",
	content: [{ type: "text", text: `part ${index} ${"x".repeat(60_000)}` }],
}));

test("a huge history is summarized in text-only chunks without a final compaction call", async () => {
	let streamCalls = 0;
	let compactCalled = false;
	const input = baseInput({
		preparation: { isSplitTurn: true, messagesToSummarize: [], turnPrefixMessages: LONG_MESSAGES },
		prompts: {
			initial: { text: SCHEMA_PROMPT, source: "bundled", path: "/tmp/schema.md" },
			update: { text: SCHEMA_PROMPT, source: "bundled", path: "/tmp/update.md" },
		},
		compactFn: async () => {
			compactCalled = true;
			return RESULT;
		},
		streamSimple: () => {
			streamCalls += 1;
			return reply(GOOD);
		},
		sessionName: "Test title",
	});

	const result = await runCustomCompaction(input);

	assert.equal(compactCalled, false);
	assert.ok(streamCalls > 1, `expected several chunk calls, got ${streamCalls}`);
	assert.match(result?.summary ?? "", /^## Objective$/m);
	assert.match(result?.summary ?? "", /^## Handoff$/m);
	assert.match(result?.summary ?? "", /Test title/);
});

test("a failing map-reduce still yields a seven-heading checkpoint", async () => {
	const input = baseInput({
		preparation: { isSplitTurn: true, messagesToSummarize: [], turnPrefixMessages: LONG_MESSAGES },
		prompts: {
			initial: { text: SCHEMA_PROMPT, source: "bundled", path: "/tmp/schema.md" },
			update: { text: SCHEMA_PROMPT, source: "bundled", path: "/tmp/update.md" },
		},
		compactFn: async () => RESULT,
		streamSimple: () => {
			throw new Error("down");
		},
		sessionName: "Test title",
	});

	const result = await runCustomCompaction(input);

	assert.ok(result?.summary.startsWith("## Objective"), result?.summary);
	for (const heading of [
		"Objective",
		"Current state",
		"Decisions that bind",
		"Open work",
		"Traps",
		"Anchors",
		"Handoff",
	]) {
		assert.match(result?.summary ?? "", new RegExp(`^## ${heading}$`, "m"));
	}
});

interface SeenMask {
	messagesToSummarize?: Array<Record<string, unknown>>;
	turnPrefixMessages?: Array<Record<string, unknown>>;
}

function bigResult(size: number, toolName = "bash"): Record<string, unknown> {
	return { role: "toolResult", toolCallId: `c${size}`, toolName, isError: false, content: [{ type: "text", text: "r".repeat(size) }] };
}

test("masking is on by default and reports what it did once", async () => {
	const preparation = {
		messagesToSummarize: [
			{ role: "user", content: [{ type: "text", text: "fix the build" }] },
			{ role: "assistant", content: [{ type: "toolCall", id: "c2000", name: "bash", arguments: { command: "npm test" } }] },
			bigResult(2000),
			bigResult(900, "web_fetch"),
		],
		firstKeptEntryId: "e1",
		tokensBefore: 5000,
	};
	let seen: SeenMask | undefined;
	const infos: string[] = [];
	const input = baseInput({
		preparation,
		mask: { ...DEFAULT_MASK_SETTINGS, enabled: true },
		compactFn: async (next) => {
			seen = next as SeenMask;
			return RESULT;
		},
		info: (message) => infos.push(message),
	});

	await runCustomCompaction(input);

	assert.ok(seen);
	const [user, assistant, masked, fetched] = seen.messagesToSummarize ?? [];
	assert.equal(user, preparation.messagesToSummarize[0]);
	assert.equal(assistant, preparation.messagesToSummarize[1]);
	assert.match(String(((masked.content as unknown[])[0] as { text: string }).text), /^r{300}\n\n\[\.\.\. 1700/);
	assert.deepEqual(fetched.content, preparation.messagesToSummarize[3].content);
	assert.equal(infos.length, 1);
	assert.match(infos[0], /masked 1 of 2 tool results/);
});

test("grounding still sees the unmasked tail of a result", async () => {
	const tailPath = "/workspace/project/src/deep/file.ts";
	const body = `${"noise ".repeat(400)}${tailPath}`;
	const preparation = {
		messagesToSummarize: [
			{ role: "user", content: [{ type: "text", text: "read it" }] },
			{
				role: "assistant",
				content: [{ type: "text", text: "checking" }, { type: "toolCall", id: "c1", name: "bash", arguments: { path: tailPath } }],
			},
			{ role: "toolResult", toolCallId: "c1", toolName: "bash", isError: false, content: [{ type: "text", text: body }] },
		],
		firstKeptEntryId: "e1",
		tokensBefore: 900,
	};
	const summary = `## Objective\n- ship it\n\n## Current state\n- edited \`${tailPath}\`.\n\n## Decisions that bind\n- none\n\n## Open work\n- verify\n\n## Traps\n- none\n\n## Anchors\n- \`${tailPath}\`\n\n## Handoff\n- run the tests`;
	const input = baseInput({
		preparation,
		mask: { ...DEFAULT_MASK_SETTINGS, enabled: true },
		compactFn: async () => ({ ...RESULT, summary }),
	});

	const result = await runCustomCompaction(input);

	assert.match(result?.summary ?? "", /workspace\/project\/src\/deep\/file\.ts/);
	assert.doesNotMatch(result?.summary ?? "", /unverified/);
});

test("a disabled mask hands the preparation through untouched", async () => {
	const preparation = { messagesToSummarize: [bigResult(2000)], firstKeptEntryId: "e1" };
	let seen: unknown;
	const input = baseInput({
		preparation,
		mask: { ...DEFAULT_MASK_SETTINGS, enabled: false },
		compactFn: async (next) => {
			seen = next;
			return RESULT;
		},
	});

	await runCustomCompaction(input);

	assert.equal(seen, preparation);
});

test("masked size decides the map-reduce trigger for a single-turn session", async () => {
	const turnPrefix = Array.from({ length: 46 }, (_, index) => ({
		role: "toolResult",
		toolCallId: `c${index}`,
		toolName: "bash",
		isError: false,
		content: [{ type: "text", text: "z".repeat(3000) }],
	}));
	turnPrefix.push({ role: "user", content: [{ type: "text", text: "keep going" }] } as (typeof turnPrefix)[number]);
	let compactCalled = false;
	const input = baseInput({
		preparation: { isSplitTurn: true, messagesToSummarize: [], turnPrefixMessages: turnPrefix },
		mask: { ...DEFAULT_MASK_SETTINGS, enabled: true },
		compactFn: async () => {
			compactCalled = true;
			return RESULT;
		},
		streamSimple: () => reply(GOOD),
	});

	await runCustomCompaction(input);

	assert.equal(compactCalled, true);
});
