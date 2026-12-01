import assert from "node:assert/strict";
import { test } from "node:test";

import {
	buildImageDrops,
	compactedDrop,
	countImages,
	DROP_MARKER,
	dropAllImages,
	IMAGE_PLACEHOLDER,
	isTooManyImageInputsError,
	pendingDropFromBranch,
	prepareDroppedContext,
	REMINDER_TEXT,
	replaceImages,
	renderDropWarning,
	shouldApplyDrop,
	shouldArmDrop,
} from "./images.ts";

const ERROR =
	'400: {"code":"invalid_request_error","message":"too many image inputs","request_id":"req_x","type":"invalid_request_error"}';

function image(data: string) {
	return { type: "image", data, mimeType: "image/png" };
}

test("detects only the Nodion too-many-image-inputs error", () => {
	const message = { role: "assistant", provider: "nodion", stopReason: "error", errorMessage: ERROR };
	assert.equal(isTooManyImageInputsError(message, "nodion"), true);
	assert.equal(isTooManyImageInputsError(message, "nodion"), true);
	assert.equal(isTooManyImageInputsError({ ...message, errorMessage: "TOO MANY IMAGE INPUTS" }, "nodion"), true);
	assert.equal(isTooManyImageInputsError({ ...message, provider: "openai" }, "nodion"), false);
	assert.equal(isTooManyImageInputsError({ ...message, role: "user" }, "nodion"), false);
	assert.equal(isTooManyImageInputsError({ ...message, stopReason: "stop" }, "nodion"), false);
	assert.equal(isTooManyImageInputsError({ ...message, errorMessage: "429 too many requests" }, "nodion"), false);
});

test("builds edits only through the cutoff and only for editable entries", () => {
	const entries = [
		{
			sourceEntry: { id: "a", type: "message" },
			messages: [{ role: "toolResult", content: [{ type: "text", text: "Read image file" }, image("a")] }],
		},
		{
			sourceEntry: { id: "b", type: "message" },
			messages: [{ role: "assistant", content: [{ type: "text", text: "The image shows a cat." }] }],
		},
		{
			sourceEntry: { id: "c", type: "message" },
			messages: [{ role: "toolResult", content: [image("c1"), image("c2")] }],
		},
		{
			sourceEntry: { id: "d", type: "message" },
			messages: [{ role: "toolResult", content: [image("d")] }],
		},
	];
	const drops = buildImageDrops(entries, "c");
	assert.deepEqual(
		drops.map((drop) => drop.targetId),
		["a", "c"],
	);
	assert.deepEqual(
		drops.map((drop) => drop.images),
		[1, 2],
	);
	assert.deepEqual(drops[0].replacement.content[0], { type: "text", text: "Read image file" });
	assert.deepEqual(drops[0].replacement.content[1], { type: "text", text: IMAGE_PLACEHOLDER });
	assert.equal(drops[0].replacement.content.length, 2);
	assert.deepEqual(buildImageDrops(entries, "b").map((drop) => drop.targetId), ["a"]);
	assert.deepEqual(buildImageDrops(entries, "missing"), []);
	assert.deepEqual(
		buildImageDrops(
			[
				{
					sourceEntry: { id: "text-first", type: "message" },
					messages: [{ role: "assistant", content: [{ type: "text", text: "only text" }] }],
				},
				{
					sourceEntry: { id: "included-later", type: "message" },
					messages: [{ role: "toolResult", content: [image("later")] }],
				},
			],
			"text-first",
		),
		[],
	);
	assert.deepEqual(
		buildImageDrops(
			[{ sourceEntry: { id: "bash", type: "message" }, messages: [{ role: "bashExecution", content: [image("b")] }] }],
			"bash",
		),
		[],
	);
	assert.deepEqual(
		buildImageDrops(
			[{ sourceEntry: { id: "custom", type: "custom_message" }, messages: [{ role: "custom", content: [image("x")] }] }],
			"custom",
		).map((drop) => drop.targetId),
		["custom"],
	);
	assert.equal(countImages(entries[0].messages[0].content), 1);
	assert.equal(countImages(entries[2].messages[0].content), 2);
	assert.equal(countImages("text"), 0);
	assert.equal(replaceImages("text"), "text");
	assert.deepEqual(entries[0].messages[0].content[1], image("a"));
	assert.deepEqual(entries[2].messages[0].content[1], image("c2"));
});

test("prepareDroppedContext drops earlier images and appends the reminder without mutating input", () => {
	const input = [
		{ role: "user", content: [{ type: "text", text: "look" }, image("a")] },
		{ role: "toolResult", content: [image("b")] },
		{ role: "assistant", content: [{ type: "text", text: "I see it." }] },
		{ role: "user", content: "continue" },
	];
	const snapshot = JSON.stringify(input);
	const next = prepareDroppedContext(input);
	assert.ok(next);
	assert.equal(countImages(next[0].content), 0);
	assert.equal(countImages(next[1].content), 0);
	assert.deepEqual(next[2], input[2]);
	assert.deepEqual(next[3].content, [
		{ type: "text", text: "continue" },
		{ type: "text", text: REMINDER_TEXT },
	]);
	assert.equal(JSON.stringify(input), snapshot);
	assert.notEqual(next, input);
	assert.notEqual(next[0], input[0]);

	const withNewImage = prepareDroppedContext([
		{ role: "toolResult", content: [image("old")] },
		{ role: "user", content: [{ type: "text", text: "new" }, image("new")] },
	]);
	assert.ok(withNewImage);
	assert.equal(countImages(withNewImage[0].content), 0);
	assert.equal(countImages(withNewImage[1].content), 1);
	const newContent = withNewImage[1].content;
	if (!Array.isArray(newContent)) throw new Error("expected the last user content to be an array");
	assert.deepEqual(newContent.at(-1), { type: "text", text: REMINDER_TEXT });

	assert.equal(
		prepareDroppedContext([
			{ role: "assistant", content: "hello" },
			{ role: "user", content: "hi" },
		]),
		undefined,
	);
	assert.equal(prepareDroppedContext([{ role: "toolResult", content: [image("x")] }]), undefined);
	assert.ok(dropAllImages([{ role: "user", content: [image("a")] }]));
	assert.equal(dropAllImages([{ role: "user", content: "no images" }]), undefined);
});

test("restores the pending marker only after the latest compaction", () => {
	const marker = (data: unknown) => ({ type: "custom", customType: DROP_MARKER, data });
	const cutoff = { type: "message", id: "m1" };
	assert.deepEqual(pendingDropFromBranch([cutoff, marker({ pending: true, cutoffEntryId: "m1" })]), {
		pending: true,
		cutoffEntryId: "m1",
	});
	assert.deepEqual(pendingDropFromBranch([cutoff]), { pending: false });
	assert.deepEqual(pendingDropFromBranch([cutoff, marker({ pending: false })]), { pending: false });
	assert.deepEqual(pendingDropFromBranch([cutoff, marker(null)]), { pending: false });
	assert.deepEqual(pendingDropFromBranch([cutoff, marker({ pending: true })]), { pending: false });
	assert.deepEqual(pendingDropFromBranch([cutoff, marker([{ pending: true, cutoffEntryId: "m1" }])]), {
		pending: false,
	});
	assert.deepEqual(
		pendingDropFromBranch([cutoff, marker({ pending: true, cutoffEntryId: "m1" }), { type: "compaction" }]),
		{ pending: false },
	);
	assert.deepEqual(
		pendingDropFromBranch([
			cutoff,
			marker({ pending: true, cutoffEntryId: "m1" }),
			{ type: "compaction" },
			marker({ pending: true, cutoffEntryId: "m2" }),
		]),
		{ pending: true, cutoffEntryId: "m2" },
	);
	assert.deepEqual(
		pendingDropFromBranch([
			cutoff,
			{ type: "custom", customType: "other", data: { pending: true, cutoffEntryId: "m1" } },
		]),
		{ pending: false },
	);
});

test("compactedDrop re-evaluates images that survive compaction", () => {
	const keptImage = {
		sourceEntry: { id: "kept-image", type: "message" },
		messages: [{ role: "toolResult", content: [image("a")] }],
	};
	const keptText = {
		sourceEntry: { id: "kept-text", type: "message" },
		messages: [{ role: "assistant", content: [{ type: "text", text: "done" }] }],
	};
	assert.deepEqual(
		compactedDrop([{ sourceEntry: { id: "compact", type: "compaction" }, messages: [] }, keptImage, keptText]),
		{ pending: true, cutoffEntryId: "kept-text" },
	);
	assert.deepEqual(
		compactedDrop([{ sourceEntry: { id: "compact", type: "compaction" }, messages: [] }, keptText]),
		{ pending: false },
	);
	assert.deepEqual(compactedDrop([]), { pending: false });
});

test("arms only for a Nodion user prompt and applies only after a completed turn", () => {
	const pending = { cutoffEntryId: "m1" };
	assert.equal(shouldArmDrop(pending, "user", "nodion", "nodion"), true);
	assert.equal(shouldArmDrop(undefined, "user", "nodion", "nodion"), false);
	assert.equal(shouldArmDrop(pending, "custom", "nodion", "nodion"), false);
	assert.equal(shouldArmDrop(pending, "user", "openai", "nodion"), false);
	assert.equal(shouldApplyDrop(true, pending, "completed"), true);
	assert.equal(shouldApplyDrop(true, pending, "error"), false);
	assert.equal(shouldApplyDrop(true, pending, "aborted"), false);
	assert.equal(shouldApplyDrop(true, undefined, "completed"), false);
	assert.equal(shouldApplyDrop(false, pending, "completed"), false);
});

test("renders the warning a user can act on", () => {
	const warning = renderDropWarning(20, 59000);
	assert.match(warning, /too many image inputs/);
	assert.match(warning, /20 images/);
	assert.match(warning, /59,000 input tokens/);
	assert.match(warning, /next message/);
	assert.match(warning, /prompt cache is broken/);
	assert.match(warning, /\/compact/);
	assert.match(renderDropWarning(1, 1000), /1 image\b/);
	assert.match(renderDropWarning(1, 1000), /1,000 input tokens/);
	assert.match(REMINDER_TEXT, /at most two images in total/);
	assert.match(REMINDER_TEXT, /ask the user/);
});
