export const ADDED: ReadonlyArray<[fact: string, pattern: RegExp]> = [
	["add.log", /console\.(log|debug)\(|^\s*print\(|fmt\.Print|println!|dbg!/im],
	["add.todo", /\bTODO\b/m],
	["add.fixme", /\b(FIXME|HACK|XXX)\b/m],
	["add.test", /^\s*(test|it|describe)\(|^func Test|^\s*def test_/m],
	["add.shebang", /^#!/],
	["add.42", /\b42\b/m],
	["add.localhost", /localhost|127\.0\.0\.1/im],
	["add.emoji", /[\u{1F300}-\u{1FAFF}]/mu],
	["add.lorem", /lorem ipsum/im],
	["add.dontouch", /(don't|do not) (touch|change|remove) this/im],
	["add.shrug", /for some reason|somehow|no idea why|not sure why/im],
	["add.unsafe", /\bunsafe\b|\bpanic\(/im],
	["add.ignore", /@ts-ignore|@ts-expect-error|eslint-disable|\/\/\s*nolint|#\s*type:\s*ignore|#\s*noqa/im],
	["add.any", /:\s*any\b|\bas any\b/im],
	["add.skip", /\.skip\(|\bt\.Skip\(|\bxit\(|@pytest\.mark\.skip|#\[ignore\]/im],
	["add.sleep", /\bsleep\(|time\.Sleep\(/im],
	["add.emptycatch", /catch\s*(\([^)]*\))?\s*\{\s*\}|except:\s*pass/im],
	["add.secret", /(api[_-]?key|password|secret|token)\s*[:=]\s*["'][^"']{8,}/im],
	["add.dash", /[\u2013\u2014]/],
	["add.eval", /\beval\(/im],
	["add.debugger", /^\s*debugger;?$|breakpoint\(\)|pdb\.set_trace/im],
	["add.conflict", /^<<<<<<< |^>>>>>>> /m],
	["add.important", /!important/im],
	["add.asserttrue", /assert\(true\)|assert\.ok\(true\)|expect\(true\)\.toBe\(true\)|assertTrue\(True\)/im],
];

export function addedFacts(text: string): string[] {
	return ADDED.filter(([, re]) => re.test(text)).map(([f]) => f);
}
