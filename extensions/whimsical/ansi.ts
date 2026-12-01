const CSI = /\x1b\[[0-?]*[ -/]*[@-~]/g;
const OSC = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;

/** Remove ANSI CSI and OSC escape sequences, which a terminal would otherwise execute. */
export function stripAnsi(text: string): string {
	return text.replace(CSI, "").replace(OSC, "");
}

/** Strip escapes and control characters, collapse whitespace, and trim: one line of plain text. */
export function cleanMessage(value: string): string {
	return stripAnsi(value)
		.replace(/[\x00-\x1f\x7f-\x9f]/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}
