import assert from "node:assert/strict";
import { test } from "node:test";

import {
	APPROVAL_ACTIONS,
	CLOSED_HINT,
	CLOSED_MODEL_HINT,
	HERE,
	MODEL_MENU_HINT,
	MODEL_MENU_TITLE,
	NEW_SESSION,
	approvalKey,
	initialApprovalState,
	renderApprovalPanel,
	type PanelTheme,
} from "./approval.ts";
import { buildModelChoices, type ModelChoice } from "./models.ts";

const big = { provider: "acme", id: "big" };
const fast = { provider: "other", id: "fast" };
const models = buildModelChoices(big, [big, fast]);

const theme: PanelTheme = {
	accent: (text) => `[accent]${text}[/accent]`,
	bold: (text) => `[bold]${text}[/bold]`,
	dim: (text) => `[dim]${text}[/dim]`,
	muted: (text) => `[muted]${text}[/muted]`,
	text: (text) => `[text]${text}[/text]`,
};

test("initialApprovalState preselects the default model and falls back to the first", () => {
	assert.deepEqual(initialApprovalState(models), { actionIndex: 0, modelIndex: 0, menuOpen: false });
	const custom: ModelChoice[] = [
		{ provider: "other", id: "fast", default: false },
		{ provider: "acme", id: "big", default: true },
	];
	assert.deepEqual(initialApprovalState(custom), { actionIndex: 0, modelIndex: 1, menuOpen: false });
	assert.deepEqual(initialApprovalState([{ provider: "other", id: "fast", default: false }]), {
		actionIndex: 0,
		modelIndex: 0,
		menuOpen: false,
	});
	assert.deepEqual(initialApprovalState([]), { actionIndex: 0, modelIndex: 0, menuOpen: false });
});

test("left and right wrap the model index only with at least two models", () => {
	let state = initialApprovalState(models);
	const left = approvalKey(state, "left", models);
	assert.equal(left.state.modelIndex, 1);
	const right = approvalKey(left.state, "right", models);
	assert.equal(right.state.modelIndex, 0);
	const one = [{ provider: "acme", id: "big", default: true }];
	const noop = approvalKey(initialApprovalState(one), "right", one);
	assert.equal(noop.state.modelIndex, 0);
	const empty = approvalKey(initialApprovalState([]), "left", []);
	assert.equal(empty.state.modelIndex, 0);
	assert.notEqual(empty.state, initialApprovalState([]));
});

test("m opens the model menu only with at least two models", () => {
	const two = approvalKey(initialApprovalState(models), "m", models);
	assert.equal(two.state.menuOpen, true);
	const one = [{ provider: "acme", id: "big", default: true }];
	assert.equal(approvalKey(initialApprovalState(one), "m", one).state.menuOpen, false);
	assert.equal(approvalKey(initialApprovalState([]), "m", []).state.menuOpen, false);
});

test("menu up and down clamp and enter or escape closes while keeping the model", () => {
	let state = { actionIndex: 0, modelIndex: 0, menuOpen: true };
	state = approvalKey(state, "up", models).state;
	assert.equal(state.modelIndex, 0);
	state = approvalKey(state, "down", models).state;
	assert.equal(state.modelIndex, 1);
	state = approvalKey(state, "down", models).state;
	assert.equal(state.modelIndex, 1);
	const closed = approvalKey(state, "enter", models);
	assert.deepEqual(closed.state, { actionIndex: 0, modelIndex: 1, menuOpen: false });
	assert.equal(closed.result, undefined);
	const escaped = approvalKey(state, "escape", models);
	assert.deepEqual(escaped.state, { actionIndex: 0, modelIndex: 1, menuOpen: false });
	assert.equal(escaped.cancelled, undefined);
	const ignored = approvalKey(state, "m", models);
	assert.deepEqual(ignored.state, state);
});

test("enter returns the selected action and model, with undefined model for an empty list", () => {
	let state = initialApprovalState(models);
	state = approvalKey(state, "down", models).state;
	state = approvalKey(state, "right", models).state;
	const picked = approvalKey(state, "enter", models);
	assert.deepEqual(picked.result, { action: HERE, model: { provider: "other", id: "fast", default: false } });
	const empty = approvalKey(initialApprovalState([]), "enter", []);
	assert.deepEqual(empty.result, { action: NEW_SESSION, model: undefined });
});

test("escape cancels the dialog", () => {
	const cancelled = approvalKey(initialApprovalState(models), "escape", models);
	assert.equal(cancelled.cancelled, true);
	assert.equal(cancelled.result, undefined);
});

test("renderer marks the selected action and shows the closed model chip", () => {
	const lines = renderApprovalPanel(
		{
			title: "Plan: demo.md | Review: none | Unverified: 0",
			actions: APPROVAL_ACTIONS,
			models,
			actionIndex: 1,
			modelIndex: 0,
			menuOpen: false,
		},
		40,
		theme,
	);
	assert.deepEqual(lines, [
		`[dim]${"─".repeat(40)}[/dim]`,
		"[bold][accent]Plan: demo.md | Review: none | Unverified: 0[/accent][/bold]",
		"",
		`[text]  ${APPROVAL_ACTIONS[0]}[/text]`,
		`[accent]> ${APPROVAL_ACTIONS[1]}[/accent]`,
		`[text]  ${APPROVAL_ACTIONS[2]}[/text]`,
		`[text]  ${APPROVAL_ACTIONS[3]}[/text]`,
		`[text]  ${APPROVAL_ACTIONS[4]}[/text]`,
		"",
		"[muted]Model: [/muted][accent]acme/big (default)[/accent]",
		`[dim]${CLOSED_MODEL_HINT}[/dim]`,
		`[dim]${"─".repeat(40)}[/dim]`,
	]);
});

test("renderer hides the chip when fewer than two models are present", () => {
	const lines = renderApprovalPanel(
		{
			title: "Plan: demo.md",
			actions: [NEW_SESSION],
			models: [{ provider: "acme", id: "big", default: true }],
			actionIndex: 0,
			modelIndex: 0,
			menuOpen: false,
		},
		20,
		theme,
	);
	assert.deepEqual(lines, [
		`[dim]${"─".repeat(20)}[/dim]`,
		"[bold][accent]Plan: demo.md[/accent][/bold]",
		"",
		`[accent]> ${NEW_SESSION}[/accent]`,
		"",
		`[dim]${CLOSED_HINT}[/dim]`,
		`[dim]${"─".repeat(20)}[/dim]`,
	]);
	assert.deepEqual(renderApprovalPanel({ title: "x", actions: [], models: [], actionIndex: 0, modelIndex: 0, menuOpen: false }, 2, theme), []);
});

test("renderer draws the open radio menu with the selected row marked", () => {
	const lines = renderApprovalPanel(
		{
			title: "Plan: demo.md",
			actions: [NEW_SESSION],
			models,
			actionIndex: 0,
			modelIndex: 1,
			menuOpen: true,
		},
		30,
		theme,
	);
	assert.deepEqual(lines.slice(4), [
		"",
		`[muted]${MODEL_MENU_TITLE}[/muted]`,
		"[text]○ acme/big (default)[/text]",
		"[accent]● other/fast[/accent]",
		`[dim]${MODEL_MENU_HINT}[/dim]`,
		`[dim]${"─".repeat(30)}[/dim]`,
	]);
});
