import assert from "node:assert/strict";
import { test } from "node:test";

import {
	DEFAULT_MASK_SETTINGS,
	describeMask,
	emptyMaskStats,
	MASK_NOTE,
	type MaskSettings,
	maskMessages,
	maskPreservesNarrative,
	maskPreparation,
	maskResultText,
} from "./mask.ts";

const ON: MaskSettings = { ...DEFAULT_MASK_SETTINGS, keepTools: [...DEFAULT_MASK_SETTINGS.keepTools] };
const OFF: MaskSettings = { ...ON, enabled: false };

function result(content: unknown, toolName = "bash"): Record<string, unknown> {
	return { role: "toolResult", toolCallId: "c1", toolName, isError: false, content };
}

function mask(list: unknown[], settings: MaskSettings = ON) {
	const stats = emptyMaskStats();
	const out = maskMessages(list, settings, stats);
	return { out: out as unknown[], stats };
}

function contentOf(value: unknown): unknown {
	if (typeof value !== "object" || value === null || !("content" in value)) return undefined;
	return value.content;
}

test("a long result becomes its head plus a note", () => {
	const text = "a".repeat(2000);
	const masked = maskResultText(text, ON);
	assert.ok(masked);
	assert.ok(masked.startsWith("a".repeat(300)));
	assert.ok(masked.includes(`[... 1700 ${MASK_NOTE}]`));
	assert.ok(masked.length < text.length);
});

test("a short result stays whole", () => {
	assert.equal(maskResultText("a".repeat(500), ON), undefined);
	assert.ok(maskResultText("a".repeat(501), ON));
});

test("headChars zero keeps only the note", () => {
	const masked = maskResultText("a".repeat(1000), { ...ON, headChars: 0 });
	assert.ok(masked?.startsWith("[... 1000 "));
});

test("masking is skipped when the note would eat the saving", () => {
	const barely = "a".repeat(560);
	assert.equal(maskResultText(barely, { ...ON, keepUnderChars: 500, headChars: 400 }), undefined);
});

test("a tool that cannot be re-run stays whole", () => {
	const text = "fetch output ".repeat(400);
	const { out, stats } = mask([result([{ type: "text", text }], "web_fetch")]);
	assert.deepEqual(contentOf(out[0]), [{ type: "text", text }]);
	assert.equal(stats.keptTool, 1);
	assert.equal(stats.masked, 0);
});

test("extra tools from settings are protected too", () => {
	const text = "x".repeat(2000);
	const { stats } = mask([result([{ type: "text", text }], "mcp_server")], { ...ON, keepTools: ["mcp_server"] });
	assert.equal(stats.keptTool, 1);
	assert.equal(stats.masked, 0);
});

test("a result carrying an image stays whole", () => {
	const text = "y".repeat(2000);
	const { out, stats } = mask([result([{ type: "text", text }, { type: "image", data: "zzz" }])]);
	const content = contentOf(out[0]);
	assert.ok(Array.isArray(content));
	assert.equal(content.length, 2);
	assert.equal(stats.keptShape, 1);
	assert.equal(stats.masked, 0);
});

test("several text blocks stay whole", () => {
	const { stats } = mask([result([{ type: "text", text: "a".repeat(900) }, { type: "text", text: "b" }])]);
	assert.equal(stats.keptShape, 1);
});

test("string content is masked like a text block", () => {
	const { out, stats } = mask([result("c".repeat(1500))]);
	const content = contentOf(out[0]);
	assert.equal(typeof content, "string");
	assert.ok(String(content).includes(MASK_NOTE));
	assert.equal(stats.masked, 1);
});

test("narrative messages come through untouched", () => {
	const user = { role: "user", content: [{ type: "text", text: "u".repeat(4000) }] };
	const assistant = {
		role: "assistant",
		content: [
			{ type: "text", text: "a".repeat(3000) },
			{ type: "toolCall", id: "c1", name: "bash", arguments: { command: "x".repeat(3000) } },
		],
	};
	const longResult = result([{ type: "text", text: "r".repeat(3000) }]);
	const { out } = mask([user, assistant, longResult]);
	assert.equal(out[0], user);
	assert.equal(out[1], assistant);
	assert.ok(maskPreservesNarrative([user, assistant, longResult], out));
});

test("the caller's preparation object is left alone", () => {
	const preparation = {
		messagesToSummarize: [result([{ type: "text", text: "r".repeat(3000) }])],
		turnPrefixMessages: [],
		firstKeptEntryId: "e1",
		tokensBefore: 900,
	};
	const before = JSON.stringify(preparation);
	const { preparation: masked, stats } = maskPreparation(preparation, ON);
	assert.notEqual(masked, preparation);
	assert.equal(JSON.stringify(preparation), before);
	assert.equal(stats.masked, 1);
	assert.equal(masked.firstKeptEntryId, "e1");
	assert.equal(masked.tokensBefore, 900);
});

test("a preparation with nothing to mask keeps its identity", () => {
	const preparation = { messagesToSummarize: [{ role: "user", content: "hi" }], firstKeptEntryId: "e1" };
	const { preparation: masked, stats } = maskPreparation(preparation, ON);
	assert.equal(masked, preparation);
	assert.equal(stats.results, 0);
});

test("a disabled mask touches nothing and leaves the stats at zero", () => {
	const list = [result([{ type: "text", text: "r".repeat(3000) }])];
	const { out, stats } = mask(list, OFF);
	assert.equal(out, list);
	assert.equal(stats.results, 0);
	assert.equal(stats.masked, 0);
});

test("masking twice changes nothing the second time", () => {
	const once = mask([result([{ type: "text", text: "r".repeat(3000) }])]);
	const twice = mask(once.out);
	assert.equal(twice.out, once.out);
	assert.equal(twice.stats.masked, 0);
});

test("stats count every branch and the character swing", () => {
	const list = [
		result([{ type: "text", text: "a".repeat(2000) }]),
		result([{ type: "text", text: "b".repeat(100) }]),
		result([{ type: "text", text: "c".repeat(2000) }], "Agent"),
		{ role: "user", content: "hi" },
	];
	const { stats } = mask(list);
	assert.equal(stats.results, 3);
	assert.equal(stats.masked, 1);
	assert.equal(stats.keptSmall, 1);
	assert.equal(stats.keptTool, 1);
	assert.equal(stats.keptShape, 0);
	assert.equal(stats.charsBefore, 4100);
	assert.ok(stats.charsAfter < stats.charsBefore);
});

test("describeMask reports the reduction and yields nothing when idle", () => {
	assert.equal(describeMask(emptyMaskStats()), undefined);
	const { stats } = mask([result([{ type: "text", text: "a".repeat(2000) }])]);
	const line = describeMask(stats);
	assert.ok(line);
	assert.match(line, /masked 1 of 1 tool results; result text \d+ to \d+ chars/);
	assert.match(line, /-\d+%/);
});

test("maskPreservesNarrative rejects a changed narrative", () => {
	const original = [{ role: "user", content: [{ type: "text", text: "keep me" }] }];
	const tampered = [{ role: "user", content: [{ type: "text", text: "changed" }] }];
	assert.equal(maskPreservesNarrative(original, tampered), false);
	assert.equal(maskPreservesNarrative(original, original), true);
	assert.equal(maskPreservesNarrative(original, []), false);
});

test("maskPreservesNarrative rejects a changed tool call", () => {
	const call = { role: "assistant", content: [{ type: "toolCall", id: "c1", name: "bash", arguments: { command: "ls" } }] };
	const renamed = { role: "assistant", content: [{ type: "toolCall", id: "c1", name: "rm", arguments: { command: "ls" } }] };
	const reargued = {
		role: "assistant",
		content: [{ type: "toolCall", id: "c1", name: "bash", arguments: { command: "rm -rf" } }],
	};
	assert.equal(maskPreservesNarrative([call], [renamed]), false);
	assert.equal(maskPreservesNarrative([call], [reargued]), false);
	assert.equal(maskPreservesNarrative([call], [call]), true);
});

test("maskPreservesNarrative rejects changed tool result metadata", () => {
	const original = [
		{ role: "toolResult", toolCallId: "c1", toolName: "bash", isError: true, content: [{ type: "text", text: "boom" }] },
	];
	const notError = [
		{ role: "toolResult", toolCallId: "c1", toolName: "bash", isError: false, content: [{ type: "text", text: "boom" }] },
	];
	const otherTool = [
		{ role: "toolResult", toolCallId: "c1", toolName: "read", isError: true, content: [{ type: "text", text: "boom" }] },
	];
	assert.equal(maskPreservesNarrative(original, notError), false);
	assert.equal(maskPreservesNarrative(original, otherTool), false);
});

test("the kept head is an exact prefix of the original", () => {
	const text = "0123456789".repeat(500);
	const masked = maskResultText(text, ON);
	assert.ok(masked);
	assert.equal(masked.slice(0, ON.headChars), text.slice(0, ON.headChars));
});
