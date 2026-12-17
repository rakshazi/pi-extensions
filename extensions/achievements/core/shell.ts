export interface Segment {
	argv: string[];
	piped: boolean;
	lead: string[];
}

const OPEN = /(?<!<)<<(?!<)-?\s*(['"]?)([A-Za-z_]\w*)\1/;
const WRAP = new Set(["time", "nohup", "exec", "command", "env", "sudo", "then", "do", "else", "elif", "if", "while", "until", "!", "{", "("]);
const ASSIGN = /^[A-Za-z_]\w*=/;
const DURATION = /^\d+(\.\d+)?[smhd]?$/;

function strip(command: string): { text: string; n: number; bodies: Map<string, string> } {
	const out: string[] = [];
	const bodies = new Map<string, string>();
	let end: string | undefined;
	let body: string[] = [];
	let n = 0;
	for (const line of command.split("\n")) {
		if (end !== undefined) {
			if (line.trim() === end) {
				bodies.set(end, body.join("\n"));
				end = undefined;
			} else body.push(line);
			continue;
		}
		out.push(line);
		const m = OPEN.exec(line);
		if (m) {
			end = m[2];
			body = [];
			n++;
		}
	}
	if (end !== undefined) bodies.set(end, body.join("\n"));
	return { text: out.join("\n"), n, bodies };
}

export function heredocs(command: string): number {
	return strip(command).n;
}

// heredoc bodies by their end word, so a `-m "$(cat <<'EOF' ...)"` commit message stays readable
export function heredocBodies(command: string): Map<string, string> {
	return strip(command).bodies;
}

const SUDO_VALUE = new Set(["-u", "-g", "-C", "-h", "-p", "-U", "-D", "-r", "-t"]);

function unwrap(tokens: string[], piped: boolean): Segment {
	const a = [...tokens];
	const lead: string[] = [];
	for (;;) {
		if (a.length < 2) break;
		if (ASSIGN.test(a[0])) a.shift();
		else if (a[0] === "sudo") {
			lead.push(a.shift()!);
			while (a.length > 1 && a[0].startsWith("-")) if (SUDO_VALUE.has(a.shift()!) && a.length > 1) a.shift();
		} else if (WRAP.has(a[0])) lead.push(a.shift()!);
		else if (a[0] === "timeout") {
			lead.push(a.shift()!);
			while (a.length > 1 && (a[0].startsWith("-") || DURATION.test(a[0]))) a.shift();
		} else break;
	}
	return { argv: a, piped, lead };
}

export function segments(command: string): Segment[] {
	const text = strip(command).text;
	const out: Segment[] = [];
	let cur: string[] = [];
	let tok = "";
	let has = false;
	let quote = "";
	let depth = 0;
	let piped = false;
	const endTok = () => {
		if (has) cur.push(tok);
		tok = "";
		has = false;
	};
	const endSeg = (next: boolean) => {
		endTok();
		if (cur.length > 0) out.push(unwrap(cur, piped));
		cur = [];
		piped = next;
	};
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		const next = text[i + 1];
		if (quote) {
			if (c === quote) quote = "";
			else if (c === "\\" && quote === '"' && next !== undefined && '$`"\\\n'.includes(next)) tok += text[++i];
			else tok += c;
		} else if (c === "'" || c === '"') {
			quote = c;
			has = true;
		} else if (c === "\\" && next !== undefined) {
			if (next !== "\n") {
				tok += next;
				has = true;
			}
			i++;
		} else if (c === "$" && next === "(") {
			depth++;
			tok += "$(";
			has = true;
			i++;
		} else if (c === ")" && depth > 0) {
			depth--;
			tok += c;
		} else if (depth > 0) tok += c;
		else if (c === " " || c === "\t") endTok();
		// a newline straight after `|` continues the pipeline
		else if (c === "\n" && cur.length === 0 && !has && piped) continue;
		else if (c === "(" && next === ")") {
			tok += "()";
			has = true;
			i++;
		} else if (c === ";" || c === "\n" || c === "(" || c === ")") endSeg(false);
		else if (c === "&") {
			if (next === "&") {
				i++;
				endSeg(false);
			} else if (tok.endsWith(">") || next === ">") {
				tok += c;
				has = true;
			} else endSeg(false);
		} else if (c === "|") {
			if (next === "|") {
				i++;
				endSeg(false);
			} else endSeg(true);
		} else {
			tok += c;
			has = true;
		}
	}
	endSeg(false);
	return out;
}
