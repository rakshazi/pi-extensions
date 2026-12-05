import assert from "node:assert/strict";
import { test } from "node:test";

import type { PromptSlot } from "./config.ts";
import {
	ADDITIONAL_FOCUS,
	CONVERSATION_END,
	CONVERSATION_START,
	type ContextLike,
	detectSummarizationKind,
	extractAdditionalFocus,
	type MessageLike,
	PREVIOUS_END,
	replaceLeadingSystemMessage,
	rewriteSummarizationContext,
	TURN_PREFIX_MARKER,
} from "./prompt.ts";

const CUSTOM: PromptSlot = { text: "CUSTOM", source: "bundled", path: "/tmp/custom.md" };
const HISTORY = `${CONVERSATION_START}user: hi\nassistant: hello\n${CONVERSATION_END}`;
const INITIAL = `${HISTORY}\n\nBUILT-IN INITIAL PROMPT`;
const UPDATE = `${HISTORY}\n\n<previous-summary>\nold summary\n</previous-summary>\n\nBUILT-IN UPDATE PROMPT`;
const UPDATE_HEAD = `${HISTORY}\n\n<previous-summary>\nold summary\n</previous-summary>`;
const TURN_PREFIX = `# Conversation\nuser: hi\n\n${TURN_PREFIX_MARKER.slice(1)}BUILT-IN TURN PREFIX`;
const TURN_PREFIX_HEAD = `# Conversation\nuser: hi\n${TURN_PREFIX_MARKER}`;

function textOf(content: unknown): string | undefined {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return undefined;
	for (let i = content.length - 1; i >= 0; i--) {
		const block = content[i];
		if (typeof block !== "object" || block === null) continue;
		if (!("type" in block) || !("text" in block)) continue;
		if (block.type === "text" && typeof block.text === "string") return block.text;
	}
	return undefined;
}

function userContext(text: string, system?: string): ContextLike {
	const messages: MessageLike[] = [];
	if (system !== undefined) messages.push({ role: "system", content: system });
	messages.push({ role: "user", content: [{ type: "text", text }], timestamp: 0 });
	return { messages };
}

function rewrittenText(context: ContextLike): string | undefined {
	const message = context.messages.find((entry) => entry.role === "user");
	return message ? textOf(message.content) : undefined;
}

test("detectSummarizationKind recognizes the three wrappers", () => {
	assert.equal(detectSummarizationKind(INITIAL), "initial");
	assert.equal(detectSummarizationKind(UPDATE, "old summary"), "update");
	assert.equal(detectSummarizationKind(TURN_PREFIX), "turnPrefix");
	assert.equal(detectSummarizationKind("plain text"), undefined);
});

test("detectSummarizationKind treats a blank previous summary as absent", () => {
	assert.equal(detectSummarizationKind(INITIAL, "   "), "initial");
});

test("an initial compaction replaces the built-in instruction block", () => {
	const context = userContext(INITIAL);
	const result = rewriteSummarizationContext(context, { initial: CUSTOM });

	assert.equal(result.kind, "initial");
	assert.equal(result.applied, true);
	assert.equal(result.reason, undefined);
	assert.equal(rewrittenText(result.context), `${HISTORY}\n\nCUSTOM`);
	assert.equal(rewrittenText(context), INITIAL);
});

test("an update replaces the block after the previous summary", () => {
	const context = userContext(UPDATE);
	const result = rewriteSummarizationContext(context, { update: CUSTOM }, "old summary");

	assert.equal(result.kind, "update");
	assert.equal(result.applied, true);
	assert.equal(rewrittenText(result.context), `${UPDATE_HEAD}\n\nCUSTOM`);
});

test("a turn prefix replaces the block after the instructions marker", () => {
	const context = userContext(TURN_PREFIX);
	const result = rewriteSummarizationContext(context, { turnPrefix: CUSTOM });

	assert.equal(result.kind, "turnPrefix");
	assert.equal(result.applied, true);
	assert.equal(rewrittenText(result.context), `${TURN_PREFIX_HEAD}CUSTOM`);
});

test("a conversation quoting the wrapper tags stays an initial compaction", () => {
	const quoted = `${CONVERSATION_START}user: the plan quotes ${CONVERSATION_END} and <previous-summary> opens\n${PREVIOUS_END}\n\nstill inside${CONVERSATION_END}\n\nBUILT-IN`;
	const context = userContext(quoted);
	const result = rewriteSummarizationContext(context, { initial: CUSTOM });

	assert.equal(result.kind, "initial");
	const cut = quoted.lastIndexOf(CONVERSATION_END) + CONVERSATION_END.length;
	assert.equal(rewrittenText(result.context), `${quoted.slice(0, cut)}\n\nCUSTOM`);
	assert.ok(rewrittenText(result.context)?.includes(`<previous-summary> opens\n${PREVIOUS_END}\n\nstill inside`));
});

test("an update whose previous summary quotes the conversation close stays an update", () => {
	const summary = `old text with ${CONVERSATION_END} inside`;
	const text = `${HISTORY}\n\n<previous-summary>\n${summary}\n</previous-summary>\n\nBUILT-IN UPDATE`;
	const result = rewriteSummarizationContext(userContext(text), { update: CUSTOM }, summary);

	assert.equal(result.kind, "update");
	assert.equal(rewrittenText(result.context), `${HISTORY}\n\n<previous-summary>\n${summary}\n</previous-summary>\n\nCUSTOM`);
});

test("an absent slot leaves the request alone", () => {
	const context = userContext(INITIAL);
	const result = rewriteSummarizationContext(context, {});

	assert.equal(result.applied, false);
	assert.equal(result.reason, "no-prompt");
	assert.equal(result.context, context);
	assert.equal(rewrittenText(result.context), INITIAL);
});

test("a slot without its marker leaves the request alone", () => {
	const text = `${CONVERSATION_START}user: hi\n`;
	const context = userContext(text);
	const result = rewriteSummarizationContext(context, { initial: CUSTOM });

	assert.equal(result.kind, "initial");
	assert.equal(result.applied, false);
	assert.equal(result.reason, "marker");
	assert.equal(rewrittenText(result.context), text);
});

test("the leading system message is replaced and no systemPrompt field appears", () => {
	const context = userContext(INITIAL, "BUILT-IN SYSTEM");
	const result = rewriteSummarizationContext(context, { initial: CUSTOM, system: CUSTOM });

	assert.equal(result.systemApplied, true);
	assert.equal(result.applied, true);
	assert.equal(result.context.messages[0].content, "CUSTOM");
	assert.equal("systemPrompt" in result.context, false);
	assert.equal(context.messages[0].content, "BUILT-IN SYSTEM");
});

test("systemApplied is false when the leading system message is missing", () => {
	const context = userContext(INITIAL);
	const result = rewriteSummarizationContext(context, { initial: CUSTOM, system: CUSTOM });

	assert.equal(result.systemApplied, false);
	assert.equal(result.applied, true);
});

test("replaceLeadingSystemMessage leaves a context without a system message unchanged", () => {
	const context = userContext(INITIAL);
	const result = replaceLeadingSystemMessage(context, "CUSTOM");

	assert.equal(result.replaced, false);
	assert.equal(result.context, context);
});

test("additional focus survives the rewrite after the custom prompt", () => {
	const context = userContext(`${INITIAL}${ADDITIONAL_FOCUS}FOCUS`);
	const result = rewriteSummarizationContext(context, { initial: CUSTOM });

	assert.equal(rewrittenText(result.context), `${HISTORY}\n\nCUSTOM${ADDITIONAL_FOCUS}FOCUS`);
	assert.equal(rewrittenText(result.context)?.split("Additional focus").length, 2);
});

test("a block without additional focus gains no marker", () => {
	const result = rewriteSummarizationContext(userContext(INITIAL), { initial: CUSTOM });

	assert.equal(rewrittenText(result.context)?.includes("Additional focus"), false);
});

test("extractAdditionalFocus reads the suffix and ignores an empty one", () => {
	assert.equal(extractAdditionalFocus(`${INITIAL}${ADDITIONAL_FOCUS}FOCUS`, 0), "FOCUS");
	assert.equal(extractAdditionalFocus(`${INITIAL}${ADDITIONAL_FOCUS}   `, 0), undefined);
	assert.equal(extractAdditionalFocus(INITIAL, 0), undefined);
});

test("the input context stays untouched", () => {
	const context = userContext(INITIAL, "BUILT-IN SYSTEM");
	const before = structuredClone(context);
	const result = rewriteSummarizationContext(context, { initial: CUSTOM, system: CUSTOM });

	assert.deepEqual(context, before);
	assert.notEqual(result.context, context);
	assert.notEqual(result.context.messages[0], context.messages[0]);
	assert.notEqual(result.context.messages[1], context.messages[1]);
});

test("string and array content are both rewritten", () => {
	const stringContext: ContextLike = { messages: [{ role: "user", content: INITIAL }] };
	const stringResult = rewriteSummarizationContext(stringContext, { initial: CUSTOM });
	assert.equal(stringResult.context.messages[0].content, `${HISTORY}\n\nCUSTOM`);
	assert.equal(stringContext.messages[0].content, INITIAL);

	const image = { type: "image", data: "abc" };
	const arrayContext: ContextLike = {
		messages: [{ role: "user", content: [image, { type: "text", text: INITIAL }] }],
	};
	const arrayResult = rewriteSummarizationContext(arrayContext, { initial: CUSTOM });
	const blocks = arrayResult.context.messages[0].content;
	assert.ok(Array.isArray(blocks));
	assert.deepEqual(blocks[0], image);
	assert.equal(textOf(blocks), `${HISTORY}\n\nCUSTOM`);
});
