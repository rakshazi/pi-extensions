import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, beforeEach, test } from "node:test";

import schemaTrim from "./index.ts";

type Handler = (event: unknown, ctx: unknown) => unknown;

const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
const agentDir = fs.mkdtempSync(path.join(os.tmpdir(), "schema-trim-"));
const configFile = path.join(agentDir, "schema-trim.json");
process.env.PI_CODING_AGENT_DIR = agentDir;

beforeEach(() => fs.rmSync(configFile, { force: true }));
after(() => {
	if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
	else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
	fs.rmSync(agentDir, { recursive: true, force: true });
});

function makeHarness(registered: string[] = ["read", "ferry"]) {
	const handlers = new Map<string, Handler[]>();
	const warnings: string[] = [];
	const pi = {
		on(event: string, handler: Handler) {
			handlers.set(event, [...(handlers.get(event) ?? []), handler]);
			return () => {};
		},
		getAllTools: () => registered.map((name) => ({ name })),
	};
	const ctx = { ui: { notify: (text: string) => void warnings.push(text) } };
	schemaTrim(pi as never);

	const fire = async (event: string, payload: unknown, context: unknown = ctx): Promise<any> => {
		let value: unknown;
		for (const handler of handlers.get(event) ?? []) {
			const returned = await handler(payload, context);
			if (returned !== undefined) value = returned;
		}
		return value;
	};
	return { fire, warnings };
}

const request = () => ({
	messages: [
		{
			role: "system",
			content: "",
			toolsAdded: [
				{ name: "ferry", description: "A long story about boats." },
				{ name: "read", description: "Read a file." },
			],
		},
		{ role: "user", content: [{ type: "text", text: "hi" }] },
	],
});
const descriptions = (result: any) => result.messages[0].toolsAdded.map((tool: any) => tool.description);

test("the request leaves with the configured description", async () => {
	fs.writeFileSync(configFile, JSON.stringify({ ferry: "Carry it across." }));
	const { fire, warnings } = makeHarness();

	assert.deepEqual(descriptions(await fire("context_with_system", request())), ["Carry it across.", "Read a file."]);
	assert.deepEqual(warnings, []);
});

test("no config file changes nothing and says nothing", async () => {
	const { fire, warnings } = makeHarness();

	assert.equal(await fire("context_with_system", request()), undefined);
	assert.deepEqual(warnings, []);
});

test("every request of a session carries the same descriptions, whatever happens to the file", async () => {
	fs.writeFileSync(configFile, JSON.stringify({ ferry: "Carry it across." }));
	const { fire } = makeHarness();
	const first = await fire("context_with_system", request());

	fs.writeFileSync(configFile, JSON.stringify({ ferry: "Something else." }));
	assert.deepEqual(await fire("context_with_system", request()), first);
	fs.rmSync(configFile);
	assert.deepEqual(await fire("context_with_system", request()), first);

	fs.writeFileSync(configFile, JSON.stringify({ ferry: "Something else." }));
	const next = makeHarness();
	assert.deepEqual(descriptions(await next.fire("context_with_system", request())), ["Something else.", "Read a file."]);
});

test("a file that appears mid-session is ignored until the next one", async () => {
	const { fire } = makeHarness();
	assert.equal(await fire("context_with_system", request()), undefined);

	fs.writeFileSync(configFile, JSON.stringify({ ferry: "Carry it across." }));
	assert.equal(await fire("context_with_system", request()), undefined);
});

test("a config path that cannot be read warns and replaces nothing", async () => {
	fs.mkdirSync(configFile);
	const { fire, warnings } = makeHarness();

	assert.equal(await fire("context_with_system", request()), undefined);
	fs.rmSync(configFile, { recursive: true });
	assert.deepEqual(warnings, ["schema-trim: schema-trim.json could not be read (EISDIR). No description was replaced."]);
});

test("a broken file warns once and the request goes out untouched", async () => {
	fs.writeFileSync(configFile, "{ ferry: ");
	const { fire, warnings } = makeHarness();

	assert.equal(await fire("context_with_system", request()), undefined);
	assert.equal(await fire("context_with_system", request()), undefined);
	assert.equal(warnings.length, 1);
	assert.match(warnings[0], /^schema-trim: schema-trim\.json: invalid JSON/);
});

test("a name no tool carries warns once and the other overrides still apply", async () => {
	fs.writeFileSync(configFile, JSON.stringify({ ferry: "Carry it across.", raed: "Typo." }));
	const { fire, warnings } = makeHarness();

	assert.deepEqual(descriptions(await fire("context_with_system", request())), ["Carry it across.", "Read a file."]);
	await fire("context_with_system", request());
	assert.deepEqual(warnings, ["schema-trim: schema-trim.json names no registered tool: raed."]);
});

test("a registered tool that this session does not declare is no warning", async () => {
	fs.writeFileSync(configFile, JSON.stringify({ ferry: "Carry it across.", barge: "Slow and flat." }));
	const { fire, warnings } = makeHarness(["read", "ferry", "barge"]);

	await fire("context_with_system", request());
	assert.deepEqual(warnings, []);
});

test("a warning that cannot be shown still leaves the first request trimmed", async () => {
	fs.writeFileSync(configFile, JSON.stringify({ ferry: "Carry it across.", raed: "Typo." }));
	const { fire } = makeHarness();

	assert.deepEqual(descriptions(await fire("context_with_system", request(), { ui: {} })), ["Carry it across.", "Read a file."]);
});

test("after a request it cannot read, the session stays untrimmed", async () => {
	fs.writeFileSync(configFile, JSON.stringify({ ferry: "Carry it across." }));
	const { fire } = makeHarness();

	assert.equal(await fire("context_with_system", { messages: null }), undefined);
	assert.equal(await fire("context_with_system", request()), undefined);
});
