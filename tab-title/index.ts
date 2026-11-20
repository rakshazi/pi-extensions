import path from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const FRAME_MS = 80;
const SETTLE_MS = 500;
const SETTLE_ATTEMPTS = 11;
const SPINNER_FRAMES = [
  "\u{280b}", "\u{2819}", "\u{2839}", "\u{2838}", "\u{283c}",
  "\u{2834}", "\u{2826}", "\u{2827}", "\u{2807}", "\u{280f}",
]; // ⠋ ⠙ ⠹ ⠸ ⠼ ⠴ ⠦ ⠧ ⠇ ⠏
const DONE = "\u{f012c}"; // nf-md-check
const ERROR = "\u{f0156}"; // nf-md-close
const BLOCKED = "\u{f0026}"; // nf-md-alert
const IDLE = "\u{f04b2}"; // nf-md-sleep

type Resting = "idle" | "done" | "error";
type VisibleState = Resting | "working" | "blocked";

export default function title(pi: ExtensionAPI): void {
  let resting: Resting = "idle";
  let runActive = false;
  let blocked = false;
  let compacting = false;
  let frame = 0;
  let spinTimer: NodeJS.Timeout | undefined;
  let settleTimer: NodeJS.Timeout | undefined;
  let settleAttempts = 0;
  let lastTitle: string | undefined;

  function text(ctx: ExtensionContext): string {
    const name = pi.getSessionName();
    if (name) return name;
    return path.basename(ctx.cwd) || ctx.cwd;
  }

  function visibleState(): VisibleState {
    if (blocked) return "blocked";
    if (runActive || compacting) return "working";
    return resting;
  }

  function glyph(): string {
    switch (visibleState()) {
      case "blocked": return BLOCKED;
      case "working": return SPINNER_FRAMES[frame];
      case "done": return DONE;
      case "error": return ERROR;
      case "idle": return IDLE;
    }
  }

  function render(ctx: ExtensionContext, force = false): void {
    if (ctx.mode !== "tui") return;
    const next = `${glyph()} ${text(ctx)}`;
    if (!force && next === lastTitle) return;
    lastTitle = next;
    ctx.ui.setTitle(next);
  }

  function stopSpin(): void {
    if (spinTimer === undefined) return;
    clearInterval(spinTimer);
    spinTimer = undefined;
  }

  function stopSettle(): void {
    settleAttempts = 0;
    if (settleTimer === undefined) return;
    clearTimeout(settleTimer);
    settleTimer = undefined;
  }

  function settle(ctx: ExtensionContext): void {
    stopSettle();
    const tick = (): void => {
      settleTimer = undefined;
      try {
        render(ctx, true);
      } catch {
        return;
      }
      settleAttempts += 1;
      if (settleAttempts < SETTLE_ATTEMPTS) settleTimer = setTimeout(tick, SETTLE_MS);
    };
    settleTimer = setTimeout(tick, 0);
  }

  function apply(ctx: ExtensionContext, force = false): void {
    stopSpin();
    frame = 0;
    render(ctx, force);
    if (ctx.mode !== "tui" || visibleState() !== "working") return;
    spinTimer = setInterval(() => {
      frame = (frame + 1) % SPINNER_FRAMES.length;
      render(ctx);
    }, FRAME_MS);
    spinTimer.unref?.();
  }

  pi.on("session_start", (_event, ctx) => {
    resting = "idle";
    runActive = false;
    blocked = false;
    compacting = false;
    lastTitle = undefined;
    stopSpin();
    settle(ctx);
  });

  pi.on("agent_start", (_event, ctx) => {
    runActive = true;
    resting = "done";
    apply(ctx);
  });

  pi.on("message_end", (event) => {
    if (event.message.role !== "assistant") return;
    resting = event.message.stopReason === "error" ? "error" : "done";
  });

  pi.on("agent_settled", (event, ctx) => {
    runActive = false;
    if (event.aborted) resting = "idle";
    apply(ctx);
  });

  pi.on("session_info_changed", (_event, ctx) => {
    render(ctx);
  });

  pi.on("input", (_event, ctx) => {
    render(ctx, true);
  });

  pi.on("session_shutdown", (_event, ctx) => {
    stopSpin();
    stopSettle();
    resting = "idle";
    runActive = false;
    blocked = false;
    compacting = false;
    render(ctx, true);
  });

  pi.on("ui_prompt_start", (event, ctx) => {
    if (event.kind === "custom") return;
    blocked = true;
    apply(ctx);
  });

  pi.on("ui_prompt_end", (event, ctx) => {
    if (event.kind === "custom") return;
    blocked = false;
    apply(ctx);
  });

  pi.on("session_before_compact", (_event, ctx) => {
    compacting = true;
    apply(ctx);
  });

  pi.on("session_compact", (_event, ctx) => {
    compacting = false;
    if (!runActive) resting = "done";
    apply(ctx);
  });

  pi.on("session_compact_failed", (event, ctx) => {
    compacting = false;
    if (event.aborted) resting = "idle";
    else if (event.errorMessage) resting = "error";
    apply(ctx);
  });
}
