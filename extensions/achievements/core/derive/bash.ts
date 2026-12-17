import { type BashTag, classifyBash, outcome } from "../classify.ts";
import { commandFacts } from "../commands.ts";
import { outputFacts } from "../output.ts";
import type { Signal } from "../types.ts";
import { type Ctx, sha1 } from "./ctx.ts";

export const BASH_SEQ = [
	"commit.night", "commit.weekend", "push.weekend", "lint.fail", "lint.recovered", "type.pass", "type.fail",
	"test.flaky", "test.rerun", "test.wall", "test.green10", "verify.trio", "commit.green", "commit.red", "commit.untested", "push.red",
];
const TYPES = /\b(tsc|mypy|pyright|go vet)\b/;

export function bash(t: Extract<Signal, { kind: "tool" }>, c: Ctx): void {
	const { s, sc, once, facts, hour, day } = c;
	const command = t.command ?? "";
	const output = t.output ?? "";
	if (t.ok) {
		facts.add("bash.ok");
		s.failRun = 0;
	} else {
		const h = sha1(command);
		if (h === s.lastFailHash) s.failRun++;
		else {
			s.failRun = 1;
			s.lastFailHash = h;
		}
		if (s.failRun === 5) facts.add("roast.command-loop");
	}
	const tags = classifyBash(command);
	if (tags.has("test")) {
		const r = outcome("test", command, output, !t.ok);
		if (r === "pass") {
			facts.add("test.pass");
			if (s.lastTest === "fail") facts.add("test.recovered");
			if (s.failedBeforeEdit && sc("edit.ok") > 0) once("red-green");
			if (s.lastTest === "none" && sc("edit.ok") >= 10) facts.add("first-try");
			s.lastTest = "pass";
		} else if (r === "fail") {
			facts.add("test.fail");
			if (sc("edit.ok") === 0) s.failedBeforeEdit = true;
			s.lastTest = "fail";
		}
		if (r !== undefined) testRun(command, r, c);
	}
	if (tags.has("lint") && outcome("lint", command, output, !t.ok) === "pass") facts.add("lint.pass");
	if (tags.has("build")) {
		const r = outcome("build", command, output, !t.ok);
		if (r === "fail") {
			facts.add("build.fail");
			s.buildFails++;
		} else if (r === "pass") {
			facts.add("build.pass");
			if (s.buildFails >= 3) facts.add("build.whisper");
			s.buildFails = 0;
		}
	}

	const cmd = commandFacts(command);
	c.add(...cmd.sins, ...outputFacts(output, t.ok));
	if (tags.has("lint")) {
		const r = outcome("lint", command, output, !t.ok);
		if (r === "fail") {
			c.add("lint.fail");
			s.lintFailed = true;
		} else if (r === "pass" && s.lintFailed) {
			c.add("lint.recovered");
			s.lintFailed = false;
		}
	}
	if (TYPES.test(command)) {
		const r = outcome("lint", command, output, !t.ok);
		if (r !== undefined) c.add(`type.${r}`);
	}
	if (["test.pass", "lint.pass"].every((f) => facts.has(f) || sc(f) > 0) && ["build.pass", "type.pass"].some((f) => facts.has(f) || sc(f) > 0)) once("verify.trio");

	attempted(tags, c);
	if (!t.ok) return;
	c.add(...cmd.facts);
	if (tags.has("commit")) facts.add("commit.ok");
	if (tags.has("push")) {
		facts.add("push.ok");
		if (day === 5 && hour >= 16) facts.add("push.friday");
		if (hour <= 4) facts.add("push.night");
	}
	if (tags.has("pr")) facts.add("pr.ok");
	if (tags.has("search")) facts.add("search.ok");
	shipped(tags, c);
}

// user_bash has no exit status and no output: command facts and the shipping tags only
export function ubash(command: string, c: Ctx): void {
	const tags = classifyBash(command);
	const cmd = commandFacts(command);
	c.add("ubash", ...cmd.facts, ...cmd.sins);
	if (tags.has("commit")) c.add("commit.ok");
	if (tags.has("push")) {
		c.add("push.ok");
		if (c.day === 5 && c.hour >= 16) c.add("push.friday");
		if (c.hour <= 4) c.add("push.night");
	}
	if (tags.has("pr")) c.add("pr.ok");
	attempted(tags, c);
	shipped(tags, c);
}

function shipped(tags: Set<BashTag>, c: Ctx): void {
	const { s, sc, hour, day } = c;
	const weekend = day === 0 || day === 6;
	if (tags.has("commit")) {
		if (hour <= 4) c.add("commit.night");
		if (weekend) c.add("commit.weekend");
		if (s.lastTest === "pass" && s.editsAtTest === sc("edit.ok")) c.add("commit.green");
	}
	if (tags.has("push") && weekend) c.add("push.weekend");
}

// the starred sins count the attempt, so a hook that rejects the commit still earns them
function attempted(tags: Set<BashTag>, c: Ctx): void {
	const { s, sc } = c;
	if (tags.has("commit") && s.lastTest === "fail") c.add("commit.red");
	if (tags.has("commit") && s.lastTest === "none" && sc("edit.ok") >= 3) c.add("commit.untested");
	if (tags.has("push") && s.lastTest === "fail") c.add("push.red");
}

function testRun(command: string, r: "pass" | "fail", c: Ctx): void {
	const { s, sc } = c;
	const edits = sc("edit.ok");
	const h = sha1(command);
	const prev = s.tests.get(h);
	const still = prev !== undefined && prev.edits === edits;
	if (still && prev.r !== r) c.add("test.flaky");
	const runs = still && prev.r === r ? prev.runs + 1 : 1;
	if (runs === 3) c.add("test.rerun");
	s.tests.set(h, { r, edits, runs });
	s.editsAtTest = edits;
	s.testFails = r === "fail" ? s.testFails + 1 : 0;
	s.testPasses = r === "pass" ? s.testPasses + 1 : 0;
	if (s.testFails === 5) c.add("test.wall");
	if (s.testPasses === 10) c.add("test.green10");
}
