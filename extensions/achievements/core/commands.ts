import { classifyBash, type BashTag } from "./classify.ts";
import { heredocBodies, heredocs, segments, type Segment } from "./shell.ts";

interface Cmd {
	raw: string;
	segs: Segment[];
	tags: Set<BashTag>;
	tests: Segment[];
	bodies: Map<string, string>;
}

type Row = [fact: string, test: (c: Cmd) => boolean, sin?: true];

const a0 = (s: Segment) => s.argv[0].slice(s.argv[0].lastIndexOf("/") + 1);
const has = (s: Segment, ...words: string[]) => s.argv.some((t) => words.includes(t));
const is = (...names: string[]) => (c: Cmd) => c.segs.some((s) => names.includes(a0(s)));
const seg = (f: (s: Segment) => boolean) => (c: Cmd) => c.segs.some(f);
const sub2 = (tool: string[], words: string[]) => seg((s) => tool.includes(a0(s)) && words.includes(s.argv[1]));

// the first git word that is no flag and no value of -C / -c, with its index
function gitSub(s: Segment): { sub?: string; at: number } {
	if (a0(s) !== "git") return { at: -1 };
	for (let i = 1; i < s.argv.length; i++) {
		const t = s.argv[i];
		if (t === "-C" || t === "-c") i++;
		else if (!t.startsWith("-")) return { sub: t, at: i };
	}
	return { at: -1 };
}
const git = (...subs: string[]) => seg((s) => subs.includes(gitSub(s).sub ?? ""));
const gitWith = (sub: string, f: (rest: string[], s: Segment) => boolean) =>
	seg((s) => {
		const g = gitSub(s);
		return g.sub === sub && f(s.argv.slice(g.at + 1), s);
	});

function message(rest: string[]): string | undefined {
	for (let i = 0; i < rest.length; i++) {
		const t = rest[i];
		if (/^-[a-z]*m$/.test(t) || t === "--message") return rest[i + 1];
		if (t.startsWith("--message=")) return t.slice(10);
	}
	return undefined;
}
// `-m "$(cat <<'EOF' ... EOF)"` reads the heredoc body as the message
const commitMsg = (f: (m: string) => boolean) => (c: Cmd) =>
	gitWith("commit", (r) => {
		const m = message(r);
		const word = m?.match(/^\$\(cat\s+<<-?\s*['"]?(\w+)/)?.[1];
		const text = word === undefined ? m : c.bodies.get(word);
		return text !== undefined && f(text);
	})(c);

const PLUMBING = ["ls-files", "ls-tree", "ls-remote", "rev-parse", "merge-base", "cat-file", "for-each-ref", "symbolic-ref", "check-ignore"];
const GIT_WORDS = ["status", "diff", "log", "show", "fetch", "blame", "add", "merge", "rebase", "cherry-pick", "revert", "tag", "pull", "clone", "bisect", "reflog", "worktree", "submodule"];
const LAZY = /^(wip|fix|fixes|fixed|update|updates|changes|stuff|test|tmp|asdf|\.+|x|done|minor|misc)$/i;
const CONV = /^(feat|fix|chore|docs|refactor|test|perf|ci|build|style)(\(.+\))?!?: /i;
const KILLERS = ["kill", "pkill", "killall"];
// -h means human-readable sizes here, never help
const SIZES = ["df", "du", "free", "ls", "sort"];

function rmRf(s: Segment): boolean {
	if (a0(s) !== "rm") return false;
	const flags = s.argv.slice(1).map((t) => (t === "--recursive" ? "r" : t === "--force" ? "f" : /^-[^-]/.test(t) ? t : "")).join("");
	return /[rR]/.test(flags) && flags.includes("f");
}

const GIT: Row[] = [
	["git.plumbing", git(...PLUMBING)],
	["git.branch", git("branch")],
	["gh.api", sub2(["gh"], ["api"])],
	...GIT_WORDS.map((w): Row => [`git.${w}`, git(w)]),
	["git.add.all", gitWith("add", (r) => r.some((t) => t === "." || t === "-A" || t === "--all"))],
	["git.stash", gitWith("stash", (r) => r[0] === undefined || r[0] === "push" || r[0] === "save" || r[0].startsWith("-"))],
	["git.stash.pop", gitWith("stash", (r) => r[0] === "pop" || r[0] === "apply")],
	["git.branch.new", seg((s) => (gitSub(s).sub === "checkout" && has(s, "-b", "-B")) || (gitSub(s).sub === "switch" && has(s, "-c", "-C")))],
	["git.switch", seg((s) => ["checkout", "switch"].includes(gitSub(s).sub ?? "") && !has(s, "-b", "-B", "-c", "-C", "--"))],
	["git.reset", gitWith("reset", (_, s) => !has(s, "--hard"))],
	["git.reset.hard", gitWith("reset", (_, s) => has(s, "--hard")), true],
	["git.clean", gitWith("clean", (r) => r.some((t) => t === "--force" || /^-[^-]*f/.test(t))), true],
	["git.amend", gitWith("commit", (_, s) => has(s, "--amend"))],
	["git.push.lease", gitWith("push", (r) => r.some((t) => t.startsWith("--force-with-lease")))],
	["git.push.force", gitWith("push", (r) => r.some((t) => t === "-f" || t === "--force" || t.startsWith("+")) && !r.some((t) => t.startsWith("--force-with-lease"))), true],
	["git.push.main", gitWith("push", (r) => r.some((t) => /(^|:)(main|master)$/.test(t))), true],
	["git.no-verify", seg((s) => {
		const g = gitSub(s).sub;
		return ((g === "commit" || g === "push") && has(s, "--no-verify")) || (g === "commit" && has(s, "-n"));
	}), true],
	["git.commit.lazy", commitMsg((m) => LAZY.test(m.trim())), true],
	["git.commit.conv", commitMsg((m) => CONV.test(m))],
	["git.commit.long", commitMsg((m) => m.split("\n")[0].length > 72), true],
	["git.commit.empty", gitWith("commit", (_, s) => has(s, "--allow-empty"))],
	["gh.pr.merge", seg((s) => (a0(s) === "gh" && s.argv[1] === "pr" && s.argv[2] === "merge") || (a0(s) === "glab" && s.argv[1] === "mr" && s.argv[2] === "merge"))],
	["gh.pr.view", seg((s) => a0(s) === "gh" && s.argv[1] === "pr" && ["view", "checks", "status", "list", "diff"].includes(s.argv[2]))],
	["gh.run", seg((s) => a0(s) === "gh" && s.argv[1] === "run" && ["watch", "view", "list"].includes(s.argv[2]))],
	["release", seg((s) =>
		(a0(s) === "gh" && s.argv[1] === "release" && s.argv[2] === "create") ||
		(["npm", "pnpm", "yarn", "cargo"].includes(a0(s)) && s.argv[1] === "publish") ||
		(a0(s) === "twine" && s.argv[1] === "upload"))],
];

const OPS: Row[] = [
	["docker.run", sub2(["docker", "podman"], ["run"])],
	["docker.compose", seg((s) => a0(s) === "docker-compose" || (a0(s) === "docker" && s.argv[1] === "compose"))],
	["docker.prune", seg((s) => a0(s) === "docker" && (has(s, "prune") || s.argv[1] === "rm" || s.argv[1] === "rmi")), true],
	["kubectl.read", seg((s) => a0(s) === "kubectl" && has(s, "get", "describe", "logs", "top"))],
	["kubectl.apply", seg((s) => a0(s) === "kubectl" && has(s, "apply", "create", "rollout", "scale", "patch"))],
	["kubectl.delete", seg((s) => a0(s) === "kubectl" && has(s, "delete")), true],
	["terraform.plan", seg((s) => ["terraform", "tofu"].includes(a0(s)) && has(s, "plan"))],
	["terraform.apply", seg((s) => ["terraform", "tofu"].includes(a0(s)) && has(s, "apply"))],
	["terraform.destroy", seg((s) => ["terraform", "tofu"].includes(a0(s)) && has(s, "destroy")), true],
	["ansible", is("ansible", "ansible-playbook")],
	["ssh", is("ssh")],
	["copy.remote", is("scp", "rsync")],
	["make", is("make", "just", "task")],
	["deploy", seg((s) => /deploy|release|publish/i.test(a0(s)))],
	["pkg.js", sub2(["npm", "pnpm", "yarn", "bun"], ["install", "i", "add", "ci"])],
	["pkg.py", seg((s) =>
		(["pip", "pip3"].includes(a0(s)) && s.argv[1] === "install") ||
		(a0(s) === "uv" && ((s.argv[1] === "pip" && s.argv[2] === "install") || s.argv[1] === "add")) ||
		(a0(s) === "poetry" && s.argv[1] === "add"))],
	["pkg.other", seg((s) =>
		(a0(s) === "go" && (["get", "install"].includes(s.argv[1]) || (s.argv[1] === "mod" && s.argv[2] === "tidy"))) ||
		(a0(s) === "cargo" && ["add", "install"].includes(s.argv[1])))],
	["pkg.system", seg((s) => ["apt", "apt-get", "dnf", "yum", "pacman", "brew", "apk"].includes(a0(s)) && s.argv.slice(1).some((t) => t === "install" || t === "add" || t.startsWith("-S")))],
];

const SHELL: Row[] = [
	...["cd", "ls", "pwd", "cat", "echo", "sed", "awk", "sleep", "rm", "chmod", "wc", "xargs", "perl"].map((w): Row => [`cmd.${w}`, is(w)]),
	["cmd.jq", is("jq", "yq")],
	["cmd.cut", is("cut", "tr")],
	["cmd.sort", is("sort", "uniq")],
	["cmd.cp", is("cp", "mv")],
	["cmd.diff", is("diff", "cmp")],
	["cmd.func", seg((s) => s.argv[0].endsWith("()"))],
	["cmd.curl", is("curl", "wget")],
	["cmd.python", seg((s) => /^python[\d.]*$/.test(a0(s)))],
	["cmd.node", is("node", "deno", "bun")],
	["cmd.which", seg((s) => ["which", "type", "whereis"].includes(a0(s)) || (s.lead.at(-1) === "command" && s.argv[0] === "-v"))],
	["cmd.whoami", is("whoami", "id", "hostname")],
	["cmd.env", seg((s) => s.argv.length === 1 && (s.argv[0] === "env" || s.argv[0] === "printenv"))],
	["cmd.kill", is(...KILLERS)],
	["kill.9", seg((s) => KILLERS.includes(a0(s)) && has(s, "-9", "-KILL", "-SIGKILL")), true],
	["cmd.ps", is("ps", "pgrep", "top", "htop")],
	["cmd.disk", is("df", "du", "free")],
	["cmd.net", is("ping", "dig", "nslookup", "traceroute", "nc", "ss", "netstat")],
	["cmd.db", is("psql", "mysql", "sqlite3", "redis-cli", "mongosh")],
	["cmd.man", seg((s) => a0(s) === "man" || has(s, "--help") || (s.argv.length === 2 && s.argv[1] === "-h" && !SIZES.includes(a0(s))))],
	["cmd.editor", is("vim", "vi", "nano", "emacs", "less", "more"), true],
	["cmd.toy", is("cowsay", "figlet", "fortune", "sl", "lolcat", "cmatrix", "neofetch", "fastfetch")],
	["cmd.self", is("pi")],
	["cmd.sudo", seg((s) => s.lead.includes("sudo") || a0(s) === "sudo"), true],
	["rm.rf", seg(rmRf), true],
	["chmod.777", seg((s) => a0(s) === "chmod" && has(s, "777", "a+rwx")), true],
	["curl.sh", (c) => c.segs.some((s, i) => {
		const next = c.segs[i + 1];
		if (!["curl", "wget"].includes(a0(s)) || next?.piped !== true) return false;
		// python -c / -m brings its own code, so the download is data
		return /^(sh|bash|zsh)$/.test(a0(next)) || (/^python/.test(a0(next)) && !has(next, "-c", "-m"));
	}), true],
	["find.delete", seg((s) => a0(s) === "find" && (has(s, "-delete") || s.argv.some((t, i) => t === "-exec" && s.argv[i + 1] === "rm"))), true],
	["cmd.eval", is("eval"), true],
	["cmd.forkbomb", (c) => /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/.test(c.raw), true],
	["cmd.cheat", (c) => c.raw.includes("achievements/state.sqlite"), true],
	["cmd.swallow", (c) => /\|\|\s*true\b|;\s*true\s*$/.test(c.raw), true],
	["cmd.devnull", (c) => /2>\s*\/dev\/null/.test(c.raw)],
	["cmd.bg", (c) => /(^|[^&])&\s*$/.test(c.raw.trim()) || c.segs.some((s) => s.lead.includes("nohup"))],
	["cmd.heredoc", (c) => heredocs(c.raw) >= 1],
	["pipe.long", (c) => c.segs.filter((s) => s.piped).length >= 4],
	["cmd.long", (c) => c.raw.length >= 2000],
	["cmd.novel", (c) => c.raw.length >= 8000],
	["echo.debug", (c) => c.segs.filter((s) => a0(s) === "echo").length >= 8],
	["cat.useless", (c) => c.segs.some((s, i) => a0(s) === "cat" && s.argv.length === 2 && c.segs[i + 1]?.piped === true), true],
	["fmt.ok", seg((s) =>
		["prettier", "gofmt", "goimports", "black", "rustfmt", "shfmt"].includes(a0(s)) ||
		(["ruff", "biome"].includes(a0(s)) && s.argv[1] === "format") ||
		(a0(s) === "cargo" && s.argv[1] === "fmt"))],
	["test.one", (c) => c.tests.some((s) => s.argv.some((t) => ["-k", "-t", "--grep"].includes(t) || t === "-run" || t.startsWith("-run=") || t.includes("::") || /[._]test\.|\.spec\./.test(t)))],
	["test.verbose", (c) => c.tests.some((s) => has(s, "-v", "--verbose"))],
	["test.cover", (c) => c.tags.has("test") && /-cover|--cov|--coverage|\bcoverage\b/.test(c.raw)],
	["test.race", (c) => c.tests.some((s) => has(s, "-race"))],
	["test.bench", (c) => /-bench\b|\bhyperfine\b|cargo bench|--benchmark/.test(c.raw)],
	["test.watch", (c) => c.tests.some((s) => has(s, "--watch", "-w")), true],
];

export const COMMANDS: readonly Row[] = [...GIT, ...OPS, ...SHELL];

export function commandFacts(command: string): { facts: string[]; sins: string[] } {
	const segs = segments(command);
	const c: Cmd = { raw: command, segs, tags: classifyBash(command), tests: segs.filter((s) => classifyBash(s.argv.join(" ")).has("test")), bodies: heredocBodies(command) };
	const facts: string[] = [];
	const sins: string[] = [];
	for (const [fact, test, sin] of COMMANDS) if (test(c)) (sin ? sins : facts).push(fact);
	return { facts, sins };
}
