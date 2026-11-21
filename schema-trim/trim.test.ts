import assert from "node:assert/strict";
import { test } from "node:test";

import { parseOverrides, trimDescriptions, unknownNames } from "./trim.ts";

const tool = (name: string, description: string) => ({ name, description, parameters: { type: "object" } });
const system = (...toolsAdded: unknown[]) => ({ role: "system", content: "", sections: { rules: "<rules/>" }, toolsAdded });
const user = (text: string) => ({ role: "user", content: [{ type: "text", text }] });

test("an override replaces the description and leaves the rest of the tool alone", () => {
	const ferry = tool("ferry", "A long story about boats.");
	const messages = [system(ferry, tool("read", "Read a file.")), user("hi")];
	const out = trimDescriptions(messages, { ferry: "Carry it across." });

	assert.deepEqual(out[0], system(tool("ferry", "Carry it across."), tool("read", "Read a file.")));
	assert.equal(out[1], messages[1]);
	assert.equal(ferry.description, "A long story about boats.", "the input is not mutated");
});

test("a tool declared in a later system message is covered too", () => {
	const patch = { role: "system", content: "", toolsAdded: [tool("ferry", "A long story about boats.")] };
	const out = trimDescriptions([system(tool("read", "Read a file.")), user("hi"), patch], { ferry: "Carry it across." });

	assert.equal((out[2] as typeof patch).toolsAdded[0].description, "Carry it across.");
});

test("the same list comes back when no declared tool has an override", () => {
	const messages = [system(tool("read", "Read a file.")), user("hi")];

	assert.equal(trimDescriptions(messages, { ferry: "Carry it across." }), messages);
	assert.equal(trimDescriptions(messages, {}), messages);
	assert.equal(trimDescriptions(messages, { read: "Read a file." }), messages, "an identical text is no change");
});

test("a tool named like an Object method gets no inherited override", () => {
	const messages = [system(tool("toString", "Stringify."), tool("constructor", "Build."))];

	assert.equal(trimDescriptions(messages, {}), messages);
});

test("system messages without tool declarations and malformed entries pass through", () => {
	const messages = [{ role: "system", content: "", sections: { skills: null } }, system(null, { description: "nameless" }), user("hi")];

	assert.equal(trimDescriptions(messages, { ferry: "Carry it across." }), messages);
});

test("parseOverrides accepts a flat object of strings", () => {
	assert.deepEqual(parseOverrides('{"ferry":"Carry it across."}'), { ferry: "Carry it across." });
	assert.deepEqual(parseOverrides("{}"), {});
});

test("parseOverrides names the problem", () => {
	assert.match(parseOverrides("{") as string, /^invalid JSON/);
	assert.equal(parseOverrides('["ferry"]'), "expected an object of tool name to description");
	assert.equal(parseOverrides("null"), "expected an object of tool name to description");
	assert.equal(parseOverrides('{"ferry":7}'), '"ferry" needs a non-empty string');
	assert.equal(parseOverrides('{"ferry":"  "}'), '"ferry" needs a non-empty string');
});

test("unknownNames lists overrides that match no registered tool", () => {
	assert.deepEqual(unknownNames({ ferry: "x", raed: "y" }, ["read", "ferry"]), ["raed"]);
	assert.deepEqual(unknownNames({}, ["read"]), []);
});
