export const CHECKPOINT_HEADINGS = [
	"Objective",
	"Current state",
	"Decisions that bind",
	"Open work",
	"Traps",
	"Anchors",
	"Handoff",
] as const;

export type CheckpointHeading = (typeof CHECKPOINT_HEADINGS)[number];

export const TURN_PREFIX_LABEL = "Newest facts (these override the checkpoint above):";
export const CHECKPOINT_MAX_TOKENS = 4000;
export const TURN_PREFIX_MAX_TOKENS = 1800;
export const TURN_PREFIX_MAX_BULLETS = 8;
export const TURN_PREFIX_MIN_BULLETS = 3;

const SECTION_CAPS: Record<CheckpointHeading, number> = {
	Objective: 2,
	"Current state": 6,
	"Decisions that bind": 4,
	"Open work": 5,
	Traps: 3,
	Anchors: 8,
	Handoff: 1,
};

const BULLET = /^\s*(?:[-*+]|\d+\.)\s+/;
const LABEL_BULLET_HASH =
	/^\s*(?:[-*+]|\d+\.)\s*#{1,6}\s*\**\s*([A-Za-z][A-Za-z &_-]{1,40}?)\s*\**\s*:\s*(.*)$/;
const LABEL_BULLET_BOLD = /^\s*(?:[-*+]|\d+\.)\s+\*\*([^*]+?)\*\*\s*:?\s*(.*)$/;
const LABEL_BULLET_PLAIN = /^\s*(?:[-*+]|\d+\.)\s+([A-Za-z][A-Za-z &_-]{1,40}?)\s*:\s*(.*)$/;
const ANY_HEADING = /^\s*(?:[-*+]|\d+\.)?\s*#{1,6}\s*#{0,6}\s*(.+?)\s*#*\s*$/;
const BOLD_HEADING = /^\s*\*\*([^*]+?)\*\*\s*:?\s*$/;
const COLON_HEADING = /^\s*([A-Za-z][A-Za-z &_-]{1,40})\s*:\s*$/;
const BULLET_LABEL_ONLY = /^\s*(?:[-*+]|\d+\.)\s+\**\s*([A-Za-z][A-Za-z &_-]{1,40}?)\s*\**\s*:?\s*$/;
const HEADING_KEYS: Record<string, CheckpointHeading> = {
	objective: "Objective",
	goal: "Objective",
	task: "Objective",
	"current state": "Current state",
	state: "Current state",
	"current status": "Current state",
	status: "Current state",
	"decisions bind": "Decisions that bind",
	"decisions that bind": "Decisions that bind",
	decisions: "Decisions that bind",
	"key decisions": "Decisions that bind",
	"open work": "Open work",
	"open items": "Open work",
	"next steps": "Open work",
	"next step": "Open work",
	"remaining work": "Open work",
	todo: "Open work",
	traps: "Traps",
	risks: "Traps",
	pitfalls: "Traps",
	blocked: "Traps",
	blockers: "Traps",
	anchors: "Anchors",
	paths: "Anchors",
	"critical context": "Anchors",
	context: "Anchors",
	handoff: "Handoff",
	"next action": "Handoff",
	next: "Handoff",
	"next concrete action": "Handoff",
};

export interface SanitizedSummary {
	text: string;
	complete: boolean;
	sections: number;
	bullets: number;
	dropped: string[];
}

function normalizeLabel(value: string): string {
	return value
		.replace(/^[#*\s]+/, "")
		.replace(/[#*:\s]+$/, "")
		.trim();
}

function headingFromKey(value: string): CheckpointHeading | undefined {
	const key = value.toLowerCase().replace(/[_*:]/g, " ").replace(/\s+/g, " ").trim();
	return HEADING_KEYS[key];
}

function headingLabel(line: string): string | undefined {
	const hash = ANY_HEADING.exec(line);
	if (hash) return normalizeLabel(hash[1]);
	const other = BOLD_HEADING.exec(line) ?? COLON_HEADING.exec(line) ?? BULLET_LABEL_ONLY.exec(line);
	if (!other) return undefined;
	const label = normalizeLabel(other[1]);
	return headingFromKey(label) ? label : undefined;
}

function schemaOf(label: string | undefined): CheckpointHeading | undefined {
	return label ? headingFromKey(label) : undefined;
}

function normalizeLabelBullets(raw: string): string {
	const lines = raw.split("\n");
	const seen = new Set<CheckpointHeading>();
	for (const line of lines) {
		const schema = schemaOf(headingLabel(line));
		if (schema) seen.add(schema);
	}
	return lines
		.map((line) => {
			const match =
				LABEL_BULLET_HASH.exec(line) ?? LABEL_BULLET_BOLD.exec(line) ?? LABEL_BULLET_PLAIN.exec(line);
			if (!match) return line;
			const heading = headingFromKey(normalizeLabel(match[1]));
			if (!heading || seen.has(heading)) return line;
			seen.add(heading);
			const content = match[2].trim();
			return content ? `## ${heading}\n- ${content}` : `## ${heading}`;
		})
		.join("\n");
}

function stripWrappers(raw: string): string {
	const withoutToolCalls = raw.replace(/<tool_call>[\s\S]*?<\/tool_call>/g, (block) => {
		const hasHeading = block.split("\n").some((line) => schemaOf(headingLabel(line)) !== undefined);
		const hasParameter = [...block.matchAll(/<parameter=([^>]*)>/g)].some(
			(match) => headingFromKey(match[1]) !== undefined,
		);
		return hasHeading || hasParameter ? block : "";
	});
	return withoutToolCalls
		.replace(/<parameter=([^>]*)>/g, (_match, key: string) => {
			const heading = headingFromKey(key);
			return heading ? `\n## ${heading}\n` : "\n";
		})
		.replace(/<\/parameter>/g, "\n")
		.replace(/<\/?(?:tool_call|function|parameter|think|thinking|result|output)[^>]*>/g, "")
		.replace(/```[a-zA-Z]*\n?/g, "")
		.replace(/<\/?think>/g, "");
}

function isNoise(line: string): boolean {
	const trimmed = line.trim();
	return !trimmed || trimmed.startsWith("|") || trimmed.startsWith("```") || /^[-*_]{3,}$/.test(trimmed);
}

function cleanSection(lines: string[], heading: CheckpointHeading): string[] {
	const kept: string[] = [];
	for (const line of lines) {
		if (isNoise(line)) continue;
		if (kept.length >= SECTION_CAPS[heading]) break;
		if (BULLET.test(line)) {
			const text = line.replace(BULLET, "").trim();
			if (text) kept.push(`- ${text}`);
			continue;
		}
		if (kept.length === 0 && (heading === "Objective" || heading === "Current state" || heading === "Anchors")) {
			kept.push(`- ${line.trim()}`);
		}
	}
	if (kept.length === 0 && heading === "Handoff") {
		const prose = lines.map((line) => line.trim()).filter((line) => line && !isNoise(line));
		if (prose.length > 0) {
			const merged = prose[0].endsWith(":") && prose[1] ? `${prose[0]} ${prose[1]}` : prose[0];
			kept.push(`- ${merged.slice(0, 300)}`);
		}
	}
	return kept;
}

export function sanitizeCheckpoint(raw: string): SanitizedSummary {
	const lines = normalizeLabelBullets(stripWrappers(raw)).split("\n");
	const start = lines.findIndex((line) => schemaOf(headingLabel(line)) === "Objective");
	const dropped: string[] = [];
	if (start === -1) return { text: "", complete: false, sections: 0, bullets: 0, dropped };

	const sections = new Map<CheckpointHeading, string[]>();
	let current: CheckpointHeading | undefined;
	for (const line of lines.slice(start)) {
		const label = headingLabel(line);
		if (label !== undefined) {
			const schema = schemaOf(label);
			if (schema && !sections.has(schema)) {
				sections.set(schema, []);
				current = schema;
			} else {
				if (!schema) dropped.push(label);
				current = undefined;
			}
			continue;
		}
		if (current) sections.get(current)?.push(line);
	}

	const out: string[] = [];
	let bullets = 0;
	let keptSections = 0;
	for (const heading of CHECKPOINT_HEADINGS) {
		const lines = sections.get(heading);
		if (!lines) continue;
		const kept = cleanSection(lines, heading);
		if (kept.length === 0) continue;
		out.push(`## ${heading}`, ...kept, "");
		bullets += kept.length;
		keptSections += 1;
	}
	const text = out.join("\n").trim();
	return {
		text,
		complete: keptSections === CHECKPOINT_HEADINGS.length && text.startsWith("## Objective") && bullets > 0,
		sections: keptSections,
		bullets,
		dropped,
	};
}

export function sanitizeTurnPrefix(raw: string): SanitizedSummary {
	const cleaned = stripWrappers(raw);
	const labels = [...cleaned.matchAll(/Newest facts(?: \(these override the checkpoint above\))?:/gi)];
	const text = labels.length > 1 && labels[1].index !== undefined ? cleaned.slice(0, labels[1].index) : cleaned;
	const bullets: string[] = [];
	for (const line of text.split("\n")) {
		if (isNoise(line) || headingLabel(line) !== undefined) continue;
		if (!BULLET.test(line)) continue;
		const bullet = line.replace(BULLET, "").trim();
		if (!bullet || /^newest facts/i.test(bullet) || /^let me\b/i.test(bullet)) continue;
		if (
			/^(?:the last line is|do not copy|write the label|no heading|copy paths and numbers|use this order|each bullet names|then write \d+ bullets)\b/i.test(
				bullet,
			)
		) {
			continue;
		}
		bullets.push(`- ${bullet.slice(0, 300).trim()}`);
	}
	const kept = bullets.slice(0, TURN_PREFIX_MAX_BULLETS);
	return {
		text: kept.length > 0 ? `${TURN_PREFIX_LABEL}\n\n${kept.join("\n")}` : "",
		complete: kept.length >= TURN_PREFIX_MIN_BULLETS,
		sections: 0,
		bullets: kept.length,
		dropped: [],
	};
}
