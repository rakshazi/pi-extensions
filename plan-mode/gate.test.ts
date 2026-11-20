import assert from "node:assert/strict";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";

import { bashBlockReason, resolvePlanTarget } from "./gate.ts";

const mustPass = [
	"rg -n foo src 2>/dev/null",
	"git log --oneline 2>&1 | head -5",
	'rg -n "status code" internal/',
	'rg -n "rm -rf" scripts/',
	'find . -name "*.go" | xargs wc -l',
	"git show HEAD:go.mod",
	"go list -deps ./...",
	"sed -n 1,40p main.go",
	"rg -n Code",
	"cat internal/code/errors.go",
	"rg -n Shutdown internal/",
	"rg -n Truncate",
	"go doc os.Chmod",
];

const mustBlock = [
	"echo hi > /tmp/x",
	"cat a.txt >> b.txt",
	"git commit -m x",
	"touch x",
	"ls; rm x",
	"npm install left-pad",
];

for (const command of mustPass) {
	test(`passes: ${command}`, () => {
		assert.equal(bashBlockReason(command), undefined);
	});
}

for (const command of mustBlock) {
	test(`blocks: ${command}`, () => {
		assert.match(bashBlockReason(command) ?? "", /^Plan mode: ".+" changes state and is blocked\./);
	});
}

test("reason names the trigger", () => {
	assert.match(bashBlockReason("touch x") ?? "", /"touch" changes state/);
	assert.match(bashBlockReason("echo hi > /tmp/x") ?? "", /^Plan mode: ">" changes state/);
});

test("resolvePlanTarget", () => {
	const cwd = "/work/repo";
	assert.equal(resolvePlanTarget("@plans/a.md", cwd), "/work/repo/plans/a.md");
	assert.equal(resolvePlanTarget("~/x.md", cwd), path.join(os.homedir(), "x.md"));
	assert.equal(resolvePlanTarget("sub/b.md", cwd), "/work/repo/sub/b.md");
	assert.equal(resolvePlanTarget("/abs/c.md", cwd), "/abs/c.md");
});
