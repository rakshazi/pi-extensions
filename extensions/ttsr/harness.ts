import ttsr from "./index.ts";

type Handler = (event: unknown, ctx: unknown) => unknown;

export interface Harness {
	branch: unknown[]; // the fake session branch, shared when passed in
	warnings: string[]; // every ui.notify text this instance produced
	pi: { on(event: string, handler: Handler): () => void; appendEntry(customType: string, data?: unknown): void };
	fire(event: string, payload: unknown): Promise<any>;
	turn(count?: number): void;
}

/** One isolated extension instance over a session branch; pass a branch in to model a resume. */
export function makeHarness(branch: unknown[] = []): Harness {
	const handlers = new Map<string, Handler[]>();
	const warnings: string[] = [];
	const pi: Harness["pi"] = {
		on(event, handler) {
			handlers.set(event, [...(handlers.get(event) ?? []), handler]);
			return () => {};
		},
		appendEntry(customType, data) {
			branch.push({ type: "custom", customType, data });
		},
	};
	const ctx = {
		ui: { notify: (text: string) => void warnings.push(text) },
		sessionManager: { getBranch: () => branch },
	};
	ttsr(pi as never);

	return {
		branch,
		warnings,
		pi,
		async fire(event, payload) {
			let result: unknown;
			for (const handler of handlers.get(event) ?? []) {
				const value = await handler(payload, ctx);
				if (value !== undefined) result = value;
			}
			return result;
		},
		turn(count = 1) {
			for (let i = 0; i < count; i++) branch.push({ type: "message", message: { role: "assistant" } });
		},
	};
}

export function writeEvent(filePath: string, content: string) {
	return {
		type: "tool_result",
		toolName: "write",
		toolCallId: "call-1",
		input: { path: filePath, content },
		content: [{ type: "text", text: "Wrote 5 lines" }],
		isError: false,
	};
}

export function editEvent(filePath: string, edits: Array<{ oldText: string; newText: string }>, toolCallId: string) {
	return {
		type: "tool_result",
		toolName: "edit",
		toolCallId,
		input: { path: filePath, edits },
		content: [{ type: "text", text: "Applied 1 edit" }],
		isError: false,
	};
}
