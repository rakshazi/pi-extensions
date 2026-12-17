import { existsSync } from "node:fs";
import { join } from "node:path";
import { getAgentDir, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Achievement, UiEvent } from "./core/types.ts";
import type { Presenter, View } from "./core/wire.ts";
import type { createBand as CreateBand } from "./ui/band.ts";
import { CARD, registerCard } from "./ui/card.ts";
import { tierOf } from "./ui/frames.ts";
import type { Queue } from "./ui/queue.ts";

const KEY = "achievements";
const TIERS = ["common", "rare", "epic", "legendary", "roast"];

// Demo samples live outside the catalog so a preview never spoils a real entry.
const DEMO: Achievement[] = (["common", "rare", "epic", "legendary"] as const).map((rarity) => ({
	id: `demo-${rarity}`,
	title: `Sample ${rarity[0].toUpperCase()}${rarity.slice(1)}`,
	category: "meta",
	rarity,
	visibility: "visible",
	description: `What a ${rarity} unlock looks like.`,
	flavor: "This one is only a rehearsal. The real ones are hiding.",
	rule: { meta: "all" },
}));
DEMO.push({ ...DEMO[0], id: "demo-roast", title: "Sample Roast", category: "roasts", roast: true, description: "What a roast looks like." });

// Everything wire() subscribes to. The gateway buffers events until the heavy modules land after startup.
const WIRE_EVENTS = [
	"session_start", "input", "user_bash", "tool_execution_start", "tool_execution_end", "turn_end",
	"agent_before_settle", "agent_settled", "session_compact", "session_compact_failed", "session_tree",
	"model_select", "thinking_level_select", "mcp_servers_change", "session_shutdown",
] as const;

type EventHandler = (event: unknown, ctx: ExtensionContext) => unknown;
interface PendingEvent {
	name: (typeof WIRE_EVENTS)[number];
	event: unknown;
	ctx: ExtensionContext;
}

export default function achievements(pi: ExtensionAPI, clock: () => Date = () => new Date()): void {
	let ctx: ExtensionContext | undefined;
	let band: Queue<Achievement> | undefined;
	let createBand: typeof CreateBand | undefined;
	let splashes: Promise<void> = Promise.resolve();
	let generation = 0;
	const demoed = new Set<string>();

	let byIdMap: Map<string, Achievement> | undefined;
	let track: { view(): View | undefined; signal(what: UiEvent): void } | undefined;
	let handlers: Map<string, EventHandler[]> | undefined;
	let loaded: Promise<void> | undefined;
	let bootTimer: NodeJS.Timeout | undefined;
	const pending: PendingEvent[] = [];

	// The splash takes keyboard focus, so it waits until the editor is empty and no half-typed prompt loses keys.
	const editorFree = (g: number): Promise<boolean> => {
		const { promise, resolve } = Promise.withResolvers<boolean>();
		const check = () => {
			if (g !== generation || !ctx) return resolve(false);
			try {
				if (ctx.ui.getEditorText().trim() === "") return resolve(true);
			} catch {
				return resolve(false);
			}
			setTimeout(check, 1000).unref();
		};
		check();
		return promise;
	};

	const splash = (a: Achievement) => {
		const g = generation;
		splashes = splashes
			.then(() => editorFree(g))
			.then(async (free) => {
				if (!free || g !== generation || !ctx) return;
				const { showSplash } = await import("./ui/splash.ts");
				if (g === generation && ctx) await showSplash(ctx, a);
			})
			.catch(() => {});
	};

	const present: Presenter = {
		celebrate(a) {
			band?.push(a);
		},
		settled(list) {
			for (const a of list) {
				pi.appendEntry(CARD, { id: a.id, title: a.title, description: a.description, flavor: a.flavor, rarity: a.rarity, roast: a.roast });
				if (a.rarity === "legendary" && !a.roast) splash(a);
			}
		},
		status(text) {
			ctx?.ui.setStatus(KEY, text);
		},
		warn(text) {
			ctx?.ui.notify(text, "warning");
		},
		stop() {
			band?.stop();
			band = undefined;
			generation++;
			ctx = undefined;
		},
	};

	const stateDir = () => join(getAgentDir(), "achievements");

	// Load the catalog, engine and wiring in the background, after startup has finished.
	const ensureLoaded = (): Promise<void> => {
		if (loaded) return loaded;
		loaded = (async () => {
			const [catalogMod, wireMod, bandMod] = await Promise.all([
				import("./catalog/index.ts"),
				import("./core/wire.ts"),
				import("./ui/band.ts"),
			]);
			byIdMap = catalogMod.byId;
			createBand = bandMod.createBand;
			const captured = new Map<string, EventHandler[]>();
			const recording = {
				on(name: string, handler: EventHandler) {
					const list = captured.get(name);
					if (list) list.push(handler);
					else captured.set(name, [handler]);
					return () => {};
				},
				getSettings: () => pi.getSettings(),
			} as unknown as ExtensionAPI;
			track = wireMod.wire(recording, { stateDir, clock, present, catalog: catalogMod.CATALOG });
			handlers = captured;
			if (ctx?.mode === "tui" && createBand && !band) band = createBand(ctx);
			const queued = pending.splice(0);
			for (const item of queued) {
				for (const handler of handlers.get(item.name) ?? []) handler(item.event, item.ctx);
			}
		})();
		return loaded;
	};

	// outside a tracked tui session the counts come straight off disk
	const stored = async (): Promise<Map<string, unknown>> => {
		if (!existsSync(join(stateDir(), "state.sqlite"))) return new Map<string, unknown>();
		try {
			const { openStore } = await import("./core/store.ts");
			const store = openStore(stateDir());
			try {
				return store.unlocked();
			} finally {
				store.close();
			}
		} catch {
			return new Map<string, unknown>();
		}
	};

	pi.on("session_start", (_event, c) => {
		ctx = c;
		demoed.clear();
		if (c.mode === "tui") {
			if (createBand) band = createBand(c);
			else if (!loaded) {
				clearTimeout(bootTimer);
				bootTimer = setTimeout(() => {
					bootTimer = undefined;
					void ensureLoaded().catch((e: unknown) => {
						ctx?.ui.notify(`achievements: failed to load (${e instanceof Error ? e.message : String(e)})`, "warning");
					});
				}, 0);
				bootTimer.unref();
			}
		}
	});

	// Buffered gateways forward to the handlers wire() registers once the modules are loaded.
	const forward = (name: PendingEvent["name"], event: unknown, c: ExtensionContext): unknown => {
		if (!handlers) {
			// session_start is handled above for band setup; wire still needs to see it in order.
			pending.push({ name, event, ctx: c });
			return undefined;
		}
		let out: unknown;
		for (const handler of handlers.get(name) ?? []) out = handler(event, c);
		return out;
	};
	const onAny = pi.on.bind(pi) as unknown as (event: string, handler: (event: unknown, ctx: ExtensionContext) => unknown) => void;
	for (const name of WIRE_EVENTS) {
		onAny(name, (event, c) => {
			if (name === "session_shutdown" && !handlers) {
				clearTimeout(bootTimer);
				bootTimer = undefined;
				pending.length = 0;
				band?.stop();
				band = undefined;
				generation++;
				ctx = undefined;
				return undefined;
			}
			return forward(name, event, c);
		});
	}

	// registered ahead of wire(): Pi runs handlers in order, and wire's start replays unseen unlocks into this band
	registerCard(pi, () => byIdMap);

	pi.registerCommand(KEY, {
		description: "Achievements: browse your collection, or demo <common|rare|epic|legendary|roast>",
		getArgumentCompletions: (prefix) =>
			TIERS.map((t) => `demo ${t}`)
				.filter((v) => v.startsWith(prefix))
				.map((v) => ({ value: v, label: v })),
		handler: async (args, c) => {
			const [verb, tier] = args.trim().split(/\s+/);
			if (verb === "") {
				if (c.mode === "tui") {
					await ensureLoaded();
					const view = track?.view();
					if (view) {
						// signalled ahead of the snapshot, so an entry unlocked by opening shows unlocked inside
						track!.signal("browser");
						const { showBrowser } = await import("./ui/browser.ts");
						const { CATALOG } = await import("./catalog/index.ts");
						return showBrowser(c, { catalog: CATALOG, ...view, onEvent: track!.signal });
					}
				}
				const [{ CATALOG }, { headline, tally }] = await Promise.all([import("./catalog/index.ts"), import("./ui/rows.ts")]);
				const view = track?.view();
				c.ui.notify(headline(tally(CATALOG, view?.unlocked ?? (await stored())), view?.roasts ?? true), "info");
				return;
			}
			const sample = verb === "demo" ? DEMO.find((a) => tierOf(a) === tier) : undefined;
			if (!sample) {
				c.ui.notify("usage: /achievements, or /achievements demo <common|rare|epic|legendary|roast>", "info");
				return;
			}
			if (c.mode === "tui" && !handlers) await ensureLoaded();
			present.celebrate(sample, true);
			if (tier === "legendary") splash(sample);
			track?.signal("demo");
			if (!demoed.has(tier)) {
				demoed.add(tier);
				if (demoed.size === TIERS.length) track?.signal("demo-all");
			}
		},
	});
}
