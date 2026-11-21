// Phantom user turns: reasoning that opens by quoting the user, and the turns where no user spoke at all.

// "The user" as a subject, so "the user's repo:" and "the user-facing API:" stay out.
const OPENER = /^\s*the user(?![\w'-])[^\n"]{0,40}[":]/i;
// Unsigned reasoning is the kind a provider gets back verbatim on every later request.
const PLAIN_REPLAY = new Set(["reasoning_content", "reasoning", "reasoning_text"]);
// A tool whose result is the user's own words.
const ASKING_TOOLS = new Set(["ask_user_question"]);
const SNIPPET_LENGTH = 160;
// The same subject, then at most a colon before the quote opens: `The user says: "..."`.
const DIRECT_QUOTE = /^\s*the user(?![\w'-])[^\n":]{0,40}:?\s*"([^"\n]{8,300})"/i;

type Part = { type?: unknown; text?: unknown; thinking?: unknown; thinkingSignature?: unknown };
type Message = { role?: unknown; content?: unknown; toolName?: unknown };
type Entry = { type?: unknown; id?: unknown; message?: unknown; content?: unknown };

function asMessage(value: unknown): Message | undefined {
	return value && typeof value === "object" ? (value as Message) : undefined;
}

function partsOf(message: Message): Part[] {
	return Array.isArray(message.content) ? (message.content as Part[]).filter((part) => part && typeof part === "object") : [];
}

function textOf(message: Message): string {
	if (typeof message.content === "string") return message.content;
	return partsOf(message)
		.map((part) => (typeof part.text === "string" ? part.text : ""))
		.join("\n");
}

const squash = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();

/** The reasoning of an assistant message that opens by quoting the user, or undefined. */
function userQuote(message: Message | undefined): string | undefined {
	if (message?.role !== "assistant") return undefined;
	for (const part of partsOf(message)) {
		if (part.type !== "thinking" || typeof part.thinking !== "string" || part.thinking.trim() === "") continue;
		if (typeof part.thinkingSignature !== "string" || !PLAIN_REPLAY.has(part.thinkingSignature)) return undefined;
		return OPENER.test(part.thinking) ? part.thinking : undefined;
	}
	return undefined;
}

/** The words the opener puts in the user's mouth, when it quotes them right away; a later quote is something else. */
function utterance(thinking: string): string | undefined {
	return DIRECT_QUOTE.exec(thinking)?.[1];
}

/** The opening line of `messages[index]` when it quotes a user message that nobody sent, or undefined. */
export function phantomAt(messages: unknown[], index: number): string | undefined {
	const thinking = userQuote(asMessage(messages[index]));
	if (thinking === undefined) return undefined;

	// A real user turn sits right before the reply; a phantom one answers tool results alone.
	const results: Message[] = [];
	let before = index - 1;
	for (; before >= 0 && asMessage(messages[before])?.role === "toolResult"; before--) {
		results.push(asMessage(messages[before]) as Message);
	}
	if (results.length === 0 || asMessage(messages[before])?.role !== "assistant") return undefined;
	if (results.some((result) => typeof result.toolName === "string" && ASKING_TOOLS.has(result.toolName))) return undefined;

	// Recalling an earlier request word for word is honest, so a quote found in the transcript clears the turn.
	const quoted = utterance(thinking);
	if (quoted) {
		const needle = squash(quoted);
		const spoken = messages.slice(0, before + 1).map(asMessage).filter((message) => message?.role === "user" || message?.role === "custom");
		if ([...spoken, ...results].some((message) => message && squash(textOf(message)).includes(needle))) return undefined;
	}

	const line = thinking.trim().split("\n")[0];
	return line.length > SNIPPET_LENGTH ? `${line.slice(0, SNIPPET_LENGTH)}...` : line;
}

/** The transcript with every user-quoting reasoning block left out; the same array when there is none. */
export function withoutUserQuotes(messages: unknown[]): unknown[] {
	let result: unknown[] | undefined;
	for (let i = 0; i < messages.length; i++) {
		const message = asMessage(messages[i]);
		if (userQuote(message) === undefined) continue;
		result ??= [...messages];
		result[i] = { ...message, content: partsOf(message as Message).filter((part) => part.type !== "thinking") };
	}
	return result ?? messages;
}

/** The messages of a session branch up to and including entry `lastId`; empty when that entry is not on it. */
export function branchMessages(entries: unknown[], lastId: unknown): unknown[] {
	const messages: unknown[] = [];
	for (const raw of entries) {
		const entry = raw && typeof raw === "object" ? (raw as Entry) : undefined;
		if (entry?.type === "message" && entry.message) messages.push(entry.message);
		else if (entry?.type === "custom_message") messages.push({ role: "custom", content: entry.content });
		if (entry?.id === lastId) return messages;
	}
	return [];
}
