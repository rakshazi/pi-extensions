const LANGS: ReadonlyArray<[string, string[]]> = [
	["lang.ts", ["ts", "tsx", "mts"]],
	["lang.js", ["js", "jsx", "mjs", "cjs"]],
	["lang.py", ["py"]],
	["lang.go", ["go"]],
	["lang.rs", ["rs"]],
	["lang.md", ["md", "mdx"]],
	["lang.json", ["json"]],
	["lang.yaml", ["yml", "yaml"]],
	["lang.toml", ["toml"]],
	["lang.sh", ["sh", "bash", "zsh"]],
	["lang.sql", ["sql"]],
	["lang.html", ["html", "htm"]],
	["lang.css", ["css", "scss", "less"]],
	["lang.c", ["c", "h", "cc", "cpp", "hpp"]],
];

type Row = [fact: string, test: (base: string, path: string) => boolean, tools?: string[]];

const WRITES = ["edit", "write"];

const FILES: readonly Row[] = [
	["file.readme", (b) => b.startsWith("readme")],
	["file.license", (b) => b.startsWith("license") || b.startsWith("copying")],
	["file.changelog", (b) => b.startsWith("changelog")],
	["file.gitignore", (b) => b === ".gitignore"],
	["file.agents", (b) => ["agents.md", "claude.md", "gemini.md", ".cursorrules"].includes(b)],
	["file.skill", (b) => b === "skill.md"],
	["file.test", (b) => /_test\.|\.test\.|\.spec\.|^test_/.test(b)],
	["file.config", (b) => /^tsconfig|^\.?eslint|^\.?prettier|^biome\.|^\.editorconfig$|^pyproject\.toml$|^setup\.cfg$|^\.golangci/.test(b)],
	["file.ci", (_, p) => /\.github\/workflows\/|\.gitlab-ci|jenkinsfile/.test(p)],
	["file.docker", (b) => /^dockerfile|^(docker-)?compose\.ya?ml$/.test(b)],
	["file.make", (b) => ["makefile", "justfile", "taskfile.yml"].includes(b)],
	["file.manifest", (b) => ["package.json", "go.mod", "cargo.toml", "requirements.txt"].includes(b)],
	["file.tmp", (_, p) => p.startsWith("/tmp/")],
	["file.lock", (b) => ["package-lock.json", "yarn.lock", "pnpm-lock.yaml", "go.sum", "cargo.lock", "uv.lock", "poetry.lock"].includes(b)],
	["file.env", (b) => b.startsWith(".env"), ["read", ...WRITES]],
	["file.vendor", (_, p) => /(^|\/)(node_modules|vendor|dist)\/|\.min\./.test(p)],
	["file.self", (_, p) => p.includes("extensions/achievements/")],
	["read.image", (b) => /\.(png|jpe?g|webp|gif)$/.test(b), ["read"]],
];

export const PATH_FACTS: readonly string[] = [...LANGS.map(([f]) => f), ...FILES.map(([f]) => f)];

// called on successful calls only; the path is lowercased here and never kept
export function pathFacts(path: string, tool: string): string[] {
	const p = path.toLowerCase();
	const base = p.slice(p.lastIndexOf("/") + 1);
	const ext = base.includes(".") ? base.slice(base.lastIndexOf(".") + 1) : "";
	const out: string[] = [];
	if (WRITES.includes(tool)) for (const [f, exts] of LANGS) if (exts.includes(ext)) out.push(f);
	for (const [f, test, tools = WRITES] of FILES) if (tools.includes(tool) && test(base, p)) out.push(f);
	return out;
}
