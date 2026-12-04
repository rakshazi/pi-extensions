import assert from "node:assert/strict";
import { test } from "node:test";

import { assertPublicUrl, isPrivateAddress, parseSafeUrl } from "./guard.ts";

test("private and loopback addresses are rejected", () => {
	for (const address of [
		"127.0.0.1",
		"10.1.2.3",
		"172.16.0.1",
		"192.168.1.1",
		"169.254.1.1",
		"::1",
		"fc00::1",
		"fe80::1",
	]) {
		assert.equal(isPrivateAddress(address), true, address);
	}
	for (const address of ["8.8.8.8", "1.1.1.1", "2001:4860:4860::8888"]) {
		assert.equal(isPrivateAddress(address), false, address);
	}
});

test("safe URL parsing blocks local hosts, credentials and odd ports", () => {
	assert.equal(parseSafeUrl("https://example.com/a?b=1#frag"), "https://example.com/a?b=1");
	assert.equal(parseSafeUrl("http://127.0.0.1/"), null);
	assert.equal(parseSafeUrl("http://localhost/"), null);
	assert.equal(parseSafeUrl("http://printer.local/"), null);
	assert.equal(parseSafeUrl("ftp://example.com/"), null);
	assert.equal(parseSafeUrl("https://user:secret@example.com/"), null);
	assert.equal(parseSafeUrl("http://example.com:22/"), null);
});

test("a public host that resolves to a private address is refused", async () => {
	await assert.rejects(assertPublicUrl("https://example.com/x", async () => [{ address: "10.0.0.1" }]), /resolves to a private address/);
});

test("a public host with a public address keeps its href", async () => {
	const url = await assertPublicUrl("https://example.com/x", async () => [{ address: "93.184.216.34" }]);
	assert.equal(url.href, "https://example.com/x");
});
