import * as path from "node:path";

/** True when any ast-grep pattern matches the source; the language comes from the file extension. */
export type AstMatch = (filePath: string, source: string, patterns: string[]) => boolean;

/** Loads ast-grep, or returns null when its packages are not installed beside the extension. */
export async function loadAstMatch(): Promise<AstMatch | null> {
	try {
		// optional native addon: a static import would take the whole extension down with it
		const napi = await import("@ast-grep/napi");
		const go = await import("@ast-grep/lang-go");
		napi.registerDynamicLanguage({ go: go.default });

		const languages = new Map<string, string>([
			["go", "go"],
			["ts", napi.Lang.TypeScript],
			["mts", napi.Lang.TypeScript],
			["cts", napi.Lang.TypeScript],
			["tsx", napi.Lang.Tsx],
			["js", napi.Lang.JavaScript],
			["mjs", napi.Lang.JavaScript],
			["cjs", napi.Lang.JavaScript],
			["jsx", napi.Lang.JavaScript],
		]);

		return (filePath, source, patterns) => {
			const language = languages.get(path.extname(filePath).slice(1).toLowerCase());
			if (!language) return false;
			try {
				const root = napi.parse(language, source).root();
				return patterns.some((pattern) => root.find(pattern) !== null);
			} catch {
				return false;
			}
		};
	} catch {
		return null;
	}
}
