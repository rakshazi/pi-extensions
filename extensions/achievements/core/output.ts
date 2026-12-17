type Row = [fact: string, test: (tail: string, whole: string, ok: boolean) => boolean];

const re = (r: RegExp): Row[1] => (tail) => r.test(tail);

export const OUTPUT: readonly Row[] = [
	["out.warning", re(/^(warning|WARN(ING)?)[: ]|: warning:/m)],
	["out.timeout", re(/timed out|deadline exceeded|ETIMEDOUT/)],
	["out.nilptr", re(/nil pointer dereference|NullPointerException|Cannot read propert(y|ies) of (undefined|null)|is not a function/)],
	["out.nofile", re(/No such file or directory/)],
	["out.5xx", re(/HTTP\/\S+ 50\d|\b50[0234] (Internal Server Error|Bad Gateway|Service Unavailable|Gateway Time-?out)|status(code)?["' :=]+50\d/i)],
	["out.404", re(/HTTP\/\S+ 404|\b404 Not Found|status(code)?["' :=]+404/i)],
	["out.deprecated", re(/[Dd]eprecat/)],
	["out.ratelimit", re(/429 Too Many Requests|HTTP\/\S+ 429|[Rr]ate limit(ed| exceeded)/)],
	["out.modmissing", re(/Cannot find module|ModuleNotFoundError|No module named/)],
	["out.traceback", re(/^Traceback \(most recent call last\)/m)],
	["out.usage", (tail, _, ok) => !ok && /^[Uu]sage: /m.test(tail)],
	["out.syntax", re(/SyntaxError|syntax error/)],
	["out.fatal", re(/^fatal: /m)],
	["out.notfound", re(/command not found/)],
	["out.killed", re(/^Killed$|exit code 137/m)],
	["out.denied", re(/[Pp]ermission denied/)],
	["out.conflict", re(/^CONFLICT \(/m)],
	["out.panic", re(/^panic: /m)],
	["out.segfault", re(/[Ss]egmentation fault|core dumped/)],
	["out.connrefused", re(/ECONNREFUSED|Connection refused/)],
	["out.dns", re(/[Cc]ould not resolve host|ENOTFOUND|Temporary failure in name resolution/)],
	["out.diskfull", re(/No space left on device/)],
	["out.portinuse", re(/EADDRINUSE|[Aa]ddress already in use/)],
	["out.assert", re(/AssertionError|assertion failed/)],
	["out.empty", (_, whole, ok) => ok && whole.trim() === ""],
	["out.huge", (_, whole) => whole.length >= 30_000],
];

export function outputFacts(output: string, ok: boolean): string[] {
	const tail = output.slice(-8000);
	return OUTPUT.filter(([, test]) => test(tail, output, ok)).map(([f]) => f);
}
