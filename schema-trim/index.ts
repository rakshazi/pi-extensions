import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { type Overrides, parseOverrides, trimDescriptions, unknownNames } from "./trim.ts";

const FILE = "schema-trim.json";

function configPath(): string {
	return path.join(process.env.PI_CODING_AGENT_DIR ?? path.join(os.homedir(), ".pi", "agent"), FILE);
}

export default function schemaTrim(pi: ExtensionAPI): void {
	let overrides: Overrides | undefined;

	// Returns the overrides plus the one warning this session gets, if any.
	function load(): { overrides: Overrides; warning?: string } {
		let text: string;
		try {
			text = fs.readFileSync(configPath(), "utf8");
		} catch (error) {
			const code = (error as NodeJS.ErrnoException).code;
			if (code === "ENOENT") return { overrides: {} }; // no file: installed and unconfigured
			return { overrides: {}, warning: `${FILE} could not be read (${code}). No description was replaced.` };
		}
		const parsed = parseOverrides(text);
		if (typeof parsed === "string") return { overrides: {}, warning: `${FILE}: ${parsed}. No description was replaced.` };
		return { overrides: parsed, warning: unknownWarning(parsed) };
	}

	function unknownWarning(parsed: Overrides): string | undefined {
		try {
			const unknown = unknownNames(
				parsed,
				pi.getAllTools().map((tool) => tool.name),
			);
			return unknown.length ? `${FILE} names no registered tool: ${unknown.join(", ")}.` : undefined;
		} catch {
			return undefined;
		}
	}

	// Read once per instance, and Pi makes one per session: a mid-session change re-reads the whole cached prompt.
	pi.on("context_with_system", (event, ctx) => {
		try {
			if (!overrides) {
				const loaded = load();
				overrides = loaded.overrides;
				try {
					if (loaded.warning) ctx.ui.notify(`schema-trim: ${loaded.warning}`, "warning");
				} catch {
					/* no UI: the trim must not depend on the warning */
				}
			}
			const messages = trimDescriptions(event.messages, overrides);
			return messages === event.messages ? undefined : { messages };
		} catch {
			overrides = {}; // fail open and stay open: trimming again later would change the descriptions mid-session
			return undefined;
		}
	});
}
