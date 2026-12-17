import { test } from "node:test";
import assert from "node:assert/strict";
import { SEQUENCES } from "./cases/sequences.ts";

for (const sc of SEQUENCES) {
	test(sc.name, () => {
		const got = sc.run();
		for (const f of sc.expect) assert.ok(got.includes(f), `expected ${f} in ${JSON.stringify(got)}`);
		for (const f of sc.absent ?? []) assert.ok(!got.includes(f), `unexpected ${f} in ${JSON.stringify(got)}`);
	});
}
