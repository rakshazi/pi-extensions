/** Stands in for a path glob too large to compile: it matches nothing, so the rule stays inert. */
const NEVER_MATCHES = /(?!)/;

export function compilePathGlob(glob: string): RegExp {
	const normalized = glob.replaceAll("\\", "/").replace(/^\.\//, "");
	try {
		return new RegExp(`^(?:.*/)?${compileGlobBody(normalized)}$`);
	} catch {
		return NEVER_MATCHES;
	}
}

/** omp's test for a `condition` token that is a path glob shorthand, such as `*.rs`. */
export function isLikelyFileGlob(value: string): boolean {
	const token = value.trim();
	if (token.length === 0) return false;
	if (/[\\^$+|()]/.test(token)) return false;
	if (!/[?*[\]{}]/.test(token)) return false;
	if (token.includes("/")) return true;
	return /^\*\.[^\s/]+$/.test(token);
}

/** Index of the `}` closing the `{` at `start`, or -1 when the brace never closes. */
function closingBrace(glob: string, start: number): number {
	let depth = 0;
	for (let i = start; i < glob.length; i++) {
		if (glob[i] === "{") depth++;
		else if (glob[i] === "}") {
			depth--;
			if (depth === 0) return i;
		}
	}
	return -1;
}

/** Splits a brace body on its top-level commas, so `{a,{b,c}}` keeps the nested pair together. */
function splitAlternatives(body: string): string[] {
	const parts: string[] = [];
	let current = "";
	let depth = 0;
	for (const char of body) {
		if (char === "{") depth++;
		if (char === "}") depth = Math.max(0, depth - 1);
		if (char === "," && depth === 0) {
			parts.push(current);
			current = "";
			continue;
		}
		current += char;
	}
	parts.push(current);
	return parts;
}

/** Compiles the path part of a glob, with `*`, `**`, `?` and `{a,b}` alternation. */
function compileGlobBody(glob: string): string {
	let body = "";
	for (let i = 0; i < glob.length; i++) {
		const char = glob[i];
		if (char === "{") {
			const close = closingBrace(glob, i);
			if (close !== -1) {
				const inner = glob.slice(i + 1, close);
				const alternatives = splitAlternatives(inner);
				body +=
					alternatives.length > 1
						? `(?:${alternatives.map((alternative) => compileGlobBody(alternative)).join("|")})`
						: `\\{${compileGlobBody(inner)}\\\}`;
				i = close;
				continue;
			}
			body += "\\{";
			continue;
		}
		if (char === "*") {
			if (glob[i + 1] === "*") {
				const atSegmentStart = i === 0 || glob[i - 1] === "/";
				if (atSegmentStart && glob[i + 2] === "/") {
					body += "(?:.*/)?";
					i += 2;
				} else if (atSegmentStart) {
					body += ".*";
					i++;
				} else {
					body += "[^/]*";
					i++;
				}
				continue;
			}
			body += "[^/]*";
			continue;
		}
		if (char === "?") {
			body += "[^/]";
			continue;
		}
		body += char.replace(/[.+^${}()|[\]\\]/g, "\\$&");
	}
	return body;
}
