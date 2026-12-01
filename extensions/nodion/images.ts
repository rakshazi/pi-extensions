// Pure image-drop decisions for a Nodion request rejected with "too many image inputs"; imports nothing.

export const DROP_MARKER = "nodion-image-drop";
export const IMAGE_PLACEHOLDER = "[image omitted: Nodion rejected the session for too many image inputs]";
export const REMINDER_TEXT =
	'[system reminder: the provider rejected an earlier request with "too many image inputs", so images from earlier in this session were dropped from context. Their files and text context remain. If the current task needs an image, re-read only that specific file, at most two images in total; if you need more, ask the user which few matter most instead of reading them all.]';
export const TOO_MANY_IMAGES = /too many image inputs/i;

export interface MessageLike {
	readonly role?: string;
	readonly provider?: string;
	readonly stopReason?: string;
	readonly errorMessage?: string;
	readonly content?: unknown;
}

export interface ContentPart {
	readonly type: string;
	readonly text?: string;
	readonly [key: string]: unknown;
}

export interface ProjectedEntryLike {
	readonly sourceEntry: { readonly id: string; readonly type: string };
	readonly messages: readonly MessageLike[];
}

export interface ImageDropEdit {
	readonly targetId: string;
	readonly replacement: { readonly content: ContentPart[] };
	readonly images: number;
}

export type PendingDrop =
	| { readonly pending: false }
	| { readonly pending: true; readonly cutoffEntryId: string };

/** True only for a failed assistant message from the given provider that names the image limit. */
export function isTooManyImageInputsError(message: MessageLike, provider: string): boolean {
	return (
		message.role === "assistant" &&
		message.provider === provider &&
		message.stopReason === "error" &&
		typeof message.errorMessage === "string" &&
		TOO_MANY_IMAGES.test(message.errorMessage)
	);
}

/** Number of image blocks in a message content array; anything else counts as zero. */
export function countImages(content: unknown): number {
	if (!Array.isArray(content)) return 0;
	let images = 0;
	for (const block of content) {
		if (block !== null && typeof block === "object" && "type" in block && block.type === "image") images++;
	}
	return images;
}

/** Replace image blocks with a text block, keeping every other block by reference. */
export function replaceImages(content: unknown, placeholder = IMAGE_PLACEHOLDER): unknown {
	if (!Array.isArray(content) || countImages(content) === 0) return content;
	return content.map((block) =>
		block !== null && typeof block === "object" && "type" in block && block.type === "image"
			? { type: "text", text: placeholder }
			: block,
	);
}

/** Build context edits for image-bearing entries through the cutoff; skip roles appendContextEdit rejects. */
export function buildImageDrops(
	entries: readonly ProjectedEntryLike[],
	cutoffEntryId: string,
	placeholder = IMAGE_PLACEHOLDER,
): ImageDropEdit[] {
	const cutoffIndex = entries.findIndex((entry) => entry.sourceEntry.id === cutoffEntryId);
	if (cutoffIndex === -1) return [];
	const drops: ImageDropEdit[] = [];
	for (let index = 0; index <= cutoffIndex; index++) {
		const entry = entries[index];
		if (entry.sourceEntry.type !== "message" && entry.sourceEntry.type !== "custom_message") continue;
		const message = entry.messages.find((candidate) => countImages(candidate.content) > 0);
		if (!message) continue;
		const editableRole =
			message.role === "user" || message.role === "assistant" || message.role === "toolResult";
		if (entry.sourceEntry.type !== "custom_message" && !editableRole) continue;
		drops.push({
			targetId: entry.sourceEntry.id,
			replacement: { content: replaceImages(message.content, placeholder) as ContentPart[] },
			images: countImages(message.content),
		});
	}
	return drops;
}

/** Drop earlier images and append the reminder to the last user message; undefined when nothing changed. */
export function prepareDroppedContext<T extends MessageLike>(
	messages: readonly T[],
	placeholder = IMAGE_PLACEHOLDER,
	reminder = REMINDER_TEXT,
): T[] | undefined {
	let lastUser = -1;
	for (let index = messages.length - 1; index >= 0; index--) {
		if (messages[index].role === "user") {
			lastUser = index;
			break;
		}
	}
	if (lastUser === -1) return undefined;
	let changed = false;
	const next = messages.map((message, index) => {
		if (index >= lastUser) return message;
		const content = replaceImages(message.content, placeholder);
		if (content === message.content) return message;
		changed = true;
		return { ...message, content };
	});
	if (!changed) return undefined;
	const last = messages[lastUser];
	const lastContent = last.content;
	const reminderPart = { type: "text", text: reminder };
	const appended =
		typeof lastContent === "string"
			? [{ type: "text", text: lastContent }, reminderPart]
			: Array.isArray(lastContent)
				? [...lastContent, reminderPart]
				: [reminderPart];
	next[lastUser] = { ...last, content: appended };
	return next;
}

/** Drop every image from every message, for estimating the post-drop input size. */
export function dropAllImages<T extends MessageLike>(messages: readonly T[], placeholder = IMAGE_PLACEHOLDER): T[] | undefined {
	let changed = false;
	const next = messages.map((message) => {
		const content = replaceImages(message.content, placeholder);
		if (content === message.content) return message;
		changed = true;
		return { ...message, content };
	});
	return changed ? next : undefined;
}

/** Restore the pending drop recorded on the branch after the latest compaction, if any. */
export function pendingDropFromBranch(branch: readonly unknown[]): PendingDrop {
	let compaction = -1;
	let marker = -1;
	let data: unknown;
	for (let index = 0; index < branch.length; index++) {
		const entry = branch[index];
		if (entry === null || typeof entry !== "object") continue;
		if ("type" in entry && entry.type === "compaction") compaction = index;
		if ("type" in entry && entry.type === "custom" && "customType" in entry && entry.customType === DROP_MARKER) {
			marker = index;
			data = "data" in entry ? entry.data : undefined;
		}
	}
	if (marker === -1 || compaction > marker) return { pending: false };
	if (data === null || typeof data !== "object" || Array.isArray(data)) return { pending: false };
	if (!("pending" in data) || data.pending !== true) return { pending: false };
	if (!("cutoffEntryId" in data) || typeof data.cutoffEntryId !== "string") return { pending: false };
	return { pending: true, cutoffEntryId: data.cutoffEntryId };
}

/** Re-evaluate a pending drop against the post-compaction projection. */
export function compactedDrop(projection: readonly ProjectedEntryLike[]): PendingDrop {
	const last = projection.at(-1);
	if (!last) return { pending: false };
	const cutoffEntryId = last.sourceEntry.id;
	if (buildImageDrops(projection, cutoffEntryId).length === 0) return { pending: false };
	return { pending: true, cutoffEntryId };
}

/** Arm the drop only for a real user prompt on the provider that reported the error. */
export function shouldArmDrop(
	pending: { readonly cutoffEntryId: string } | undefined,
	messageType: string,
	activeProvider: string | undefined,
	provider: string,
): boolean {
	return pending !== undefined && messageType === "user" && activeProvider === provider;
}

/** Apply the drop only after the armed run's turn completed. */
export function shouldApplyDrop(
	armed: boolean,
	pending: { readonly cutoffEntryId: string } | undefined,
	outcome: string,
): boolean {
	return armed && pending !== undefined && outcome === "completed";
}

export function renderDropWarning(imageCount: number, inputTokens: number): string {
	const images = `${imageCount} image${imageCount === 1 ? "" : "s"}`;
	return `nodion: the provider rejected the request with "too many image inputs". The session keeps all text context, but the ${images} read so far will be dropped from model context on your next message. The prompt cache is broken, so that message replays about ${inputTokens.toLocaleString("en-US")} input tokens. The images stay in the transcript and can be re-read. Run /compact first if you would rather shrink the session; the drop still applies to any images the compaction keeps.`;
}
