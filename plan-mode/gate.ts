import * as os from "node:os";
import * as path from "node:path";

// Upstream DESTRUCTIVE_PATTERNS minus the editor entry and every /i: commands are lowercase, identifiers are not.
const DESTRUCTIVE_PATTERNS = [
	/\brm\b/,
	/\brmdir\b/,
	/\bmv\b/,
	/\bcp\b/,
	/\bmkdir\b/,
	/\btouch\b/,
	/\bchmod\b/,
	/\bchown\b/,
	/\bchgrp\b/,
	/\bln\b/,
	/\btee\b/,
	/\btruncate\b/,
	/\bdd\b/,
	/\bshred\b/,
	/(^|[^<])>(?!>)/,
	/>>/,
	/\bnpm\s+(install|uninstall|update|ci|link|publish)/,
	/\byarn\s+(add|remove|install|publish)/,
	/\bpnpm\s+(add|remove|install|publish)/,
	/\bpip\s+(install|uninstall)/,
	/\bapt(-get)?\s+(install|remove|purge|update|upgrade)/,
	/\bbrew\s+(install|uninstall|upgrade)/,
	/\bgit\s+(add|commit|push|pull|merge|rebase|reset|checkout|branch\s+-[dD]|stash|cherry-pick|revert|tag|init|clone)/,
	/\bsudo\b/,
	/\bsu\b/,
	/\bkill\b/,
	/\bpkill\b/,
	/\bkillall\b/,
	/\breboot\b/,
	/\bshutdown\b/,
	/\bsystemctl\s+(start|stop|restart|enable|disable)/,
	/\bservice\s+\S+\s+(start|stop|restart)/,
];

export function resolvePlanTarget(input: string, cwd: string): string {
	let p = input.startsWith("@") ? input.slice(1) : input;
	if (p === "~") p = os.homedir();
	else if (p.startsWith("~/")) p = path.join(os.homedir(), p.slice(2));
	return path.resolve(cwd, p);
}

// A tripwire against a model that forgot it is planning; the sandbox is the isolation.
export function bashBlockReason(command: string): string | undefined {
	const cleaned = command
		.replace(/'[^']*'|"[^"]*"/g, "")
		.replace(/&>\s*\/dev\/null/g, "")
		.replace(/\d*>&\d+/g, "")
		.replace(/\d*>\s*\/dev\/null/g, "");
	for (const pattern of DESTRUCTIVE_PATTERNS) {
		const m = cleaned.match(pattern);
		if (m) {
			return `Plan mode: "${m[0].trim()}" changes state and is blocked. You are planning: use a read-only command, or write this action into the plan as a step.`;
		}
	}
	return undefined;
}
