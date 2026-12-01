import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test, type TestContext } from "node:test";

import whimsical from "./index.ts";
import { stripAnsi } from "./effects.ts";
import { STANDARD_MESSAGES } from "./messages.ts";

type Handler = (event: unknown, ctx: unknown) => unknown;
interface Command {
	description?: string;
	handler: (args: string, ctx: unknown) => unknown;
}

interface WorkingCall {
	message: string | undefined;
	args: number;
}
interface IndicatorCall {
	options: { frames?: string[]; intervalMs?: number } | undefined;
	args: number;
}
interface WidgetCall {
	key: string;
	content: string[] | undefined;
	args: number;
}
interface NotifyCall {
	message: string;
	type?: string;
}

function setup(t: TestContext) {
	const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
	const agentDir = fs.mkdtempSync(path.join(os.tmpdir(), "whimsical-"));
	process.env.PI_CODING_AGENT_DIR = agentDir;
	t.after(() => {
		if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
		else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
		fs.rmSync(agentDir, { recursive: true, force: true });
	});

	const handlers = new Map<string, Handler[]>();
	const commands = new Map<string, Command>();
	const calls = {
		working: [] as WorkingCall[],
		indicator: [] as IndicatorCall[],
		widget: [] as WidgetCall[],
		notify: [] as NotifyCall[],
	};
	const ctx = {
		mode: "tui" as "tui" | "rpc" | "json" | "print",
		ui: {
			notify(message: string, type?: "info" | "warning" | "error") {
				calls.notify.push({ message, type });
			},
			setWorkingMessage(message?: string) {
				calls.working.push({ message, args: arguments.length });
			},
			setWorkingIndicator(options?: { frames?: string[]; intervalMs?: number }) {
				calls.indicator.push({ options, args: arguments.length });
			},
			setWidget(key: string, content?: string[] | undefined) {
				calls.widget.push({ key, content, args: arguments.length });
			},
		},
	};
	const pi = {
		on(event: string, handler: Handler) {
			handlers.set(event, [...(handlers.get(event) ?? []), handler]);
			return () => {};
		},
		registerCommand(name: string, options: Command) {
			commands.set(name, options);
		},
	};
	whimsical(pi as never);

	const fire = async (event: string, payload: unknown = {}): Promise<void> => {
		for (const handler of handlers.get(event) ?? []) await handler(payload, ctx);
	};

	return { configFile: path.join(agentDir, "whimsical.json"), calls, commands, ctx, fire };
}

test("no config file means plain mode and the bundled pool", async (t) => {
	const h = setup(t);
	await h.fire("session_start", { type: "session_start", reason: "startup" });
	assert.deepEqual(h.calls.notify, []);

	await h.fire("agent_start", { type: "agent_start" });
	const working = h.calls.working.at(-1);
	assert.ok(working);
	assert.equal(working.args, 1);
	assert.ok(STANDARD_MESSAGES.includes(working.message ?? ""));
	assert.deepEqual(h.calls.indicator, []);
	assert.deepEqual(h.calls.widget, []);

	await h.fire("agent_settled", { type: "agent_settled", aborted: false });
});

test("a configured pool emits only its own line across five turns", async (t) => {
	const h = setup(t);
	fs.writeFileSync(h.configFile, JSON.stringify({ messages: ["only mine"] }));
	await h.fire("session_start", { type: "session_start", reason: "startup" });
	await h.fire("agent_start", { type: "agent_start" });
	for (let turn = 0; turn < 5; turn++) await h.fire("turn_start", { type: "turn_start", turnIndex: turn });

	const runMessages = h.calls.working.filter((call) => call.args === 1);
	assert.equal(runMessages.length, 6);
	assert.ok(runMessages.every((call) => call.message === "only mine"));
	assert.deepEqual(h.calls.indicator, []);
	assert.deepEqual(h.calls.widget, []);

	await h.fire("agent_settled", { type: "agent_settled", aborted: false });
});

test("invalid JSON warns once and keeps the bundled pool", async (t) => {
	const h = setup(t);
	fs.writeFileSync(h.configFile, "{ nope");
	await h.fire("session_start", { type: "session_start", reason: "startup" });

	assert.equal(h.calls.notify.length, 1);
	assert.match(h.calls.notify[0].message, /^whimsical: whimsical\.json is not valid JSON/);

	await h.fire("agent_start", { type: "agent_start" });
	const working = h.calls.working.at(-1);
	assert.ok(working);
	assert.ok(STANDARD_MESSAGES.includes(working.message ?? ""));

	await h.fire("agent_settled", { type: "agent_settled", aborted: false });
});

test("an empty array disables messages without touching indicator or widget", async (t) => {
	const h = setup(t);
	fs.writeFileSync(h.configFile, JSON.stringify({ messages: [] }));
	await h.fire("session_start", { type: "session_start", reason: "startup" });

	assert.ok(h.calls.notify.some((call) => call.message.includes("messages has no usable strings")));

	await h.fire("agent_start", { type: "agent_start" });
	await h.fire("turn_start", { type: "turn_start", turnIndex: 0 });

	const runMessages = h.calls.working.filter((call) => call.args === 1);
	assert.ok(runMessages.length >= 1);
	assert.ok(runMessages.every((call) => call.message === undefined));
	assert.deepEqual(h.calls.indicator, []);
	assert.deepEqual(h.calls.widget, []);

	await h.fire("agent_settled", { type: "agent_settled", aborted: false });
});

test("funny mode paints a rainbow message, one indicator frame and the beam widget", async (t) => {
	const h = setup(t);
	fs.writeFileSync(h.configFile, JSON.stringify({ mode: "funny", messages: ["alpha", "beta"] }));
	await h.fire("session_start", { type: "session_start", reason: "startup" });
	await h.fire("agent_start", { type: "agent_start" });

	const working = h.calls.working.at(-1);
	assert.ok(working);
	assert.equal(working.args, 1);
	assert.ok(["alpha", "beta"].includes(stripAnsi(working.message ?? "")));

	const indicator = h.calls.indicator.at(-1);
	assert.ok(indicator);
	assert.equal(indicator.args, 1);
	assert.equal(indicator.options?.frames?.length, 1);

	const widget = h.calls.widget.at(-1);
	assert.ok(widget);
	assert.equal(widget.key, "whimsical");
	assert.ok(widget.content);
	assert.equal(widget.content.length, 2);
	assert.match(stripAnsi(widget.content[0]), /JAPANEESINGU BIIMU/);

	await h.fire("session_shutdown", { type: "session_shutdown" });
});

test("agent_settled clears the loader and shows the BOOOM card", async (t) => {
	const h = setup(t);
	fs.writeFileSync(h.configFile, JSON.stringify({ mode: "funny", messages: ["alpha", "beta"] }));
	await h.fire("session_start", { type: "session_start", reason: "startup" });
	await h.fire("agent_start", { type: "agent_start" });
	for (let turn = 0; turn < 5; turn++) await h.fire("turn_start", { type: "turn_start", turnIndex: turn });
	await h.fire("tool_result", { type: "tool_result" });
	await h.fire("agent_settled", { type: "agent_settled", aborted: false });

	const working = h.calls.working.at(-1);
	assert.ok(working);
	assert.equal(working.args, 0);
	assert.equal(working.message, undefined);

	const indicator = h.calls.indicator.at(-1);
	assert.ok(indicator);
	assert.equal(indicator.args, 0);

	const widget = h.calls.widget.at(-1);
	assert.ok(widget);
	assert.ok(widget.content);
	assert.match(stripAnsi(widget.content.join("\n")), /BOOOM!/);

	await h.fire("session_shutdown", { type: "session_shutdown" });
});

test("session_shutdown clears the widget and stops the timers", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
	const h = setup(t);
	fs.writeFileSync(h.configFile, JSON.stringify({ mode: "funny", messages: ["alpha", "beta"] }));
	await h.fire("session_start", { type: "session_start", reason: "startup" });
	await h.fire("agent_start", { type: "agent_start" });
	await h.fire("session_shutdown", { type: "session_shutdown" });

	const widget = h.calls.widget.at(-1);
	assert.ok(widget);
	assert.equal(widget.content, undefined);

	const counts = {
		working: h.calls.working.length,
		indicator: h.calls.indicator.length,
		widget: h.calls.widget.length,
	};
	t.mock.timers.tick(150);
	assert.equal(h.calls.working.length, counts.working);
	assert.equal(h.calls.indicator.length, counts.indicator);
	assert.equal(h.calls.widget.length, counts.widget);
});

test("plain mode also changes the message on each turn", async (t) => {
	const h = setup(t);
	fs.writeFileSync(h.configFile, JSON.stringify({ mode: "plain", messages: ["alpha", "beta"] }));
	await h.fire("session_start", { type: "session_start", reason: "startup" });
	await h.fire("agent_start", { type: "agent_start" });

	const first = h.calls.working.at(-1)?.message;
	assert.ok(["alpha", "beta"].includes(first ?? ""));
	await h.fire("turn_start", { type: "turn_start", turnIndex: 0 });
	assert.equal(h.calls.working.at(-1)?.message, first);
	await h.fire("turn_start", { type: "turn_start", turnIndex: 1 });
	const second = h.calls.working.at(-1)?.message;
	assert.ok(["alpha", "beta"].includes(second ?? ""));
	assert.notEqual(second, first);

	await h.fire("agent_settled", { type: "agent_settled", aborted: false });
	await h.fire("session_shutdown", { type: "session_shutdown" });
});

test("plain mode changes the message every 30 seconds", async (t) => {
	t.mock.timers.enable({ apis: ["setInterval"] });
	const h = setup(t);
	fs.writeFileSync(h.configFile, JSON.stringify({ mode: "plain", messages: ["alpha", "beta"] }));
	await h.fire("session_start", { type: "session_start", reason: "startup" });
	await h.fire("agent_start", { type: "agent_start" });

	const first = h.calls.working.at(-1)?.message;
	assert.ok(["alpha", "beta"].includes(first ?? ""));
	const before = h.calls.working.length;

	t.mock.timers.tick(29_999);
	assert.equal(h.calls.working.length, before);
	t.mock.timers.tick(1);
	assert.equal(h.calls.working.length, before + 1);
	const second = h.calls.working.at(-1)?.message;
	assert.ok(["alpha", "beta"].includes(second ?? ""));
	assert.notEqual(second, first);

	await h.fire("agent_settled", { type: "agent_settled", aborted: false });
	const stopped = h.calls.working.length;
	t.mock.timers.tick(60_000);
	assert.equal(h.calls.working.length, stopped);
});

test("a plain-mode run never touches the indicator or widget", async (t) => {
	const h = setup(t);
	fs.writeFileSync(h.configFile, JSON.stringify({ mode: "plain", messages: ["alpha", "beta"] }));
	await h.fire("session_start", { type: "session_start", reason: "startup" });
	await h.fire("agent_start", { type: "agent_start" });
	for (let turn = 0; turn < 3; turn++) await h.fire("turn_start", { type: "turn_start", turnIndex: turn });
	await h.fire("agent_settled", { type: "agent_settled", aborted: false });
	await h.fire("session_shutdown", { type: "session_shutdown" });

	assert.deepEqual(h.calls.indicator, []);
	assert.deepEqual(h.calls.widget, []);
});

test("an rpc session makes no working-message, indicator or widget calls", async (t) => {
	const h = setup(t);
	h.ctx.mode = "rpc";
	fs.writeFileSync(h.configFile, JSON.stringify({ mode: "funny", messages: ["alpha", "beta"] }));
	await h.fire("session_start", { type: "session_start", reason: "startup" });
	await h.fire("agent_start", { type: "agent_start" });
	await h.fire("turn_start", { type: "turn_start", turnIndex: 0 });
	await h.fire("tool_result", { type: "tool_result" });
	await h.fire("agent_settled", { type: "agent_settled", aborted: false });
	await h.fire("session_shutdown", { type: "session_shutdown" });

	assert.deepEqual(h.calls.working, []);
	assert.deepEqual(h.calls.indicator, []);
	assert.deepEqual(h.calls.widget, []);
});

function registeredCommand(h: ReturnType<typeof setup>): Command {
	const command = h.commands.get("whimsical");
	assert.ok(command);
	return command;
}

test("the whimsical command is registered", (t) => {
	const h = setup(t);
	const command = registeredCommand(h);
	assert.equal(command.description, "Whimsical working messages");
	assert.equal(typeof command.handler, "function");
});

test("status reports the mode and the message count", async (t) => {
	const h = setup(t);
	await h.fire("session_start", { type: "session_start", reason: "startup" });
	await registeredCommand(h).handler("status", h.ctx);

	const status = h.calls.notify.at(-1);
	assert.ok(status);
	assert.equal(status.message, `whimsical: mode=plain, ${STANDARD_MESSAGES.length} messages bundled`);

	fs.writeFileSync(h.configFile, JSON.stringify({ mode: "funny", messages: ["one", "two"] }));
	await h.fire("session_start", { type: "session_start", reason: "startup" });
	await registeredCommand(h).handler("status", h.ctx);

	const configured = h.calls.notify.at(-1);
	assert.ok(configured);
	assert.equal(configured.message, `whimsical: mode=funny, 2 messages from ${h.configFile}`);
});

test("plain and funny switch the mode and the effect level", async (t) => {
	const h = setup(t);
	fs.writeFileSync(h.configFile, JSON.stringify({ mode: "plain", messages: ["alpha", "beta"] }));
	await h.fire("session_start", { type: "session_start", reason: "startup" });
	await h.fire("agent_start", { type: "agent_start" });
	assert.deepEqual(h.calls.widget, []);
	assert.deepEqual(h.calls.indicator, []);

	await registeredCommand(h).handler("funny", h.ctx);
	assert.equal(h.calls.notify.at(-1)?.message, "whimsical: mode=funny");
	assert.ok(h.calls.widget.length > 0);
	assert.ok(h.calls.indicator.length > 0);
	assert.ok(["alpha", "beta"].includes(stripAnsi(h.calls.working.at(-1)?.message ?? "")));

	await registeredCommand(h).handler("plain", h.ctx);
	assert.equal(h.calls.notify.at(-1)?.message, "whimsical: mode=plain");
	assert.equal(h.calls.widget.at(-1)?.content, undefined);
	assert.equal(h.calls.indicator.at(-1)?.args, 0);
	const plainWorking = h.calls.working.at(-1);
	assert.ok(plainWorking);
	assert.ok(["alpha", "beta"].includes(plainWorking.message ?? ""));
	assert.equal(stripAnsi(plainWorking.message ?? ""), plainWorking.message);

	await h.fire("session_shutdown", { type: "session_shutdown" });
});

test("reload re-reads a rewritten config file", async (t) => {
	const h = setup(t);
	fs.writeFileSync(h.configFile, JSON.stringify({ messages: ["first"] }));
	await h.fire("session_start", { type: "session_start", reason: "startup" });

	fs.writeFileSync(h.configFile, JSON.stringify({ messages: ["second"] }));
	await registeredCommand(h).handler("reload", h.ctx);
	assert.equal(h.calls.notify.at(-1)?.message, "whimsical: reloaded, mode=plain, 1 messages");

	await h.fire("agent_start", { type: "agent_start" });
	assert.equal(stripAnsi(h.calls.working.at(-1)?.message ?? ""), "second");

	await h.fire("session_shutdown", { type: "session_shutdown" });
});

test("an idle preview shows the configured line in a temporary widget", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const h = setup(t);
	fs.writeFileSync(h.configFile, JSON.stringify({ messages: ["solo"] }));
	await h.fire("session_start", { type: "session_start", reason: "startup" });

	await registeredCommand(h).handler("preview", h.ctx);
	const widget = h.calls.widget.at(-1);
	assert.ok(widget);
	assert.equal(widget.key, "whimsical");
	assert.ok(widget.content);
	assert.equal(widget.content.length, 2);
	const plain = stripAnsi(widget.content.join("\n"));
	assert.match(plain, /WHIMSICAL PREVIEW/);
	assert.ok(plain.includes("solo"));

	t.mock.timers.tick(4000);
	assert.equal(h.calls.widget.at(-1)?.content, undefined);
});

test("an unknown action warns with the usage literal", async (t) => {
	const h = setup(t);
	await registeredCommand(h).handler("wat", h.ctx);

	const warning = h.calls.notify.at(-1);
	assert.ok(warning);
	assert.equal(
		warning.message,
		'whimsical: unknown action "wat"; usage: /whimsical [plain|funny|reload|status|preview]',
	);
	assert.equal(warning.type, "warning");
});

test("a run clears a preview that is still showing", async (t) => {
	const h = setup(t);
	fs.writeFileSync(h.configFile, JSON.stringify({ messages: ["solo"] }));
	await h.fire("session_start", { type: "session_start", reason: "startup" });
	await registeredCommand(h).handler("preview", h.ctx);
	assert.ok(h.calls.widget.at(-1)?.content);

	await h.fire("agent_start", { type: "agent_start" });
	assert.equal(h.calls.widget.at(-1)?.content, undefined);

	await h.fire("session_shutdown", { type: "session_shutdown" });
});

test("session_shutdown clears a preview that is still showing", async (t) => {
	const h = setup(t);
	fs.writeFileSync(h.configFile, JSON.stringify({ messages: ["solo"] }));
	await h.fire("session_start", { type: "session_start", reason: "startup" });
	await registeredCommand(h).handler("preview", h.ctx);
	assert.ok(h.calls.widget.at(-1)?.content);

	await h.fire("session_shutdown", { type: "session_shutdown" });
	assert.equal(h.calls.widget.at(-1)?.content, undefined);
});
