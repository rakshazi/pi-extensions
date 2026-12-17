import { test } from "node:test";
import assert from "node:assert/strict";
import { heredocBodies, heredocs, segments } from "../core/shell.ts";

const argv = (c: string) => segments(c).map((s) => s.argv);

test("the plan's mixed command: quotes, assignments, pipes, substitution, ||", () => {
	const s = segments(`cd x && FOO=1 git -C y commit -m 'a; b | c' 2>&1 | tail -3; echo "$(ls | wc -l)" || true`);
	assert.deepEqual(s.map((x) => x.argv), [["cd", "x"], ["git", "-C", "y", "commit", "-m", "a; b | c", "2>&1"], ["tail", "-3"], ["echo", "$(ls | wc -l)"], ["true"]]);
	assert.deepEqual(s.map((x) => x.piped), [false, false, true, false, false]);
});

test("heredoc bodies vanish and are counted; a here-string is no heredoc", () => {
	const c = "python3 - <<'EOF'\nimport os\ngit stash\nEOF\ngit stash";
	assert.deepEqual(argv(c), [["python3", "-", "<<EOF"], ["git", "stash"]]);
	assert.equal(heredocs(c), 1);
	assert.deepEqual(argv("grep x <<<foo; git stash"), [["grep", "x", "<<<foo"], ["git", "stash"]]);
	assert.equal(heredocs("grep x <<<foo; git stash"), 0);
	assert.equal(heredocs("cat <<-A\nx\nA\ncat <<\"B\"\ny\nB"), 2);
});

test("wrappers move into lead, timeout takes its duration along, and a bare wrapper stays", () => {
	assert.deepEqual(segments("timeout 30 sudo rm -rf /tmp/x &"), [{ argv: ["rm", "-rf", "/tmp/x"], piped: false, lead: ["timeout", "sudo"] }]);
	assert.deepEqual(segments("env"), [{ argv: ["env"], piped: false, lead: [] }]);
	assert.deepEqual(segments("command -v jq"), [{ argv: ["-v", "jq"], piped: false, lead: ["command"] }]);
	assert.deepEqual(segments("timeout -k 5 1m nohup make"), [{ argv: ["make"], piped: false, lead: ["timeout", "nohup"] }]);
	assert.deepEqual(argv("A=1 B=2 node x.js"), [["node", "x.js"]]);
});

test("if/then/fi splits into its commands", () => {
	assert.deepEqual(argv("if grep -q x f; then echo y; fi"), [["grep", "-q", "x", "f"], ["echo", "y"], ["fi"]]);
});

test("quoted newline stays in one token; redirections keep their &", () => {
	assert.deepEqual(argv(`echo "a\nb"; ls`), [["echo", "a\nb"], ["ls"]]);
	assert.deepEqual(argv("make 2>&1 &>/dev/null"), [["make", "2>&1", "&>/dev/null"]]);
	assert.deepEqual(argv("a & b"), [["a"], ["b"]]);
});

test("nested substitution stays whole, an open heredoc eats the rest, empty gives nothing", () => {
	assert.deepEqual(argv("echo $(a $(b | c) | d); e"), [["echo", "$(a $(b | c) | d)"], ["e"]]);
	assert.deepEqual(argv("cat <<EOF\nrm -rf /\ngit push"), [["cat", "<<EOF"]]);
	assert.deepEqual(segments(""), []);
	assert.deepEqual(segments(" ;; \n "), []);
});

test("a newline after a pipe continues the pipeline", () => {
	const s = segments("go test ./... |\n  tail -3");
	assert.deepEqual(s.map((x) => x.argv), [["go", "test", "./..."], ["tail", "-3"]]);
	assert.deepEqual(s.map((x) => x.piped), [false, true]);
});

test("sudo drops its flags and their values", () => {
	assert.deepEqual(segments("sudo -u root -E rm -rf /x"), [{ argv: ["rm", "-rf", "/x"], piped: false, lead: ["sudo"] }]);
});

test("subshell parens end a segment, a function's () stays in its name", () => {
	assert.deepEqual(argv("(cd x && make)"), [["cd", "x"], ["make"]]);
	assert.equal(argv("f() { ls; }")[0][0], "f()");
});

test("double quotes keep a backslash before an ordinary char", () => {
	assert.deepEqual(argv(`grep "a\\.b\\"c" f`), [["grep", `a\\.b"c`, "f"]]);
});

test("heredoc bodies are kept per delimiter, an open one included", () => {
	assert.deepEqual([...heredocBodies("cat <<'A'\nx\nA\ncat <<B\ny\nz")], [["A", "x"], ["B", "y\nz"]]);
});
