# @rakshazi/whimsical

Working messages with personality: your own lines, and a JAPANEESINGU BIIMU beam console for when plain text is not enough.

```bash
pi install npm:@rakshazi/whimsical
```

Or install the whole set from git: `pi install git:github.com/rakshazi/pi-extensions`.

## Modes

| Mode | What it does |
|---|---|
| `plain` (default) | One of your lines under the spinner, a new one each turn and every 30 seconds while a turn runs long. |
| `funny` | The same lines in rainbow, with a beam bar, mana bar, kaomoji, Japanese SFX, a one-frame spinner, and a BOOOM card when the run settles. |

`funny` needs the TUI: print, JSON and RPC sessions get no working-message effects.

## Configuration

The file is `~/.pi/agent/whimsical.json` (or `$PI_CODING_AGENT_DIR/whimsical.json`):

```json
{
	"mode": "plain",
	"messages": ["Summoning semicolons...", "Bribing the compiler..."]
}
```

- `mode`: `"plain"` or `"funny"`. Defaults to `"plain"`.
- `messages`: the working lines. The array **replaces** the bundled pool completely, it does not add to it. `[]` turns messages off.

The file is read at session start. After editing it, run `/whimsical reload`, or start a new session. `/whimsical` also takes `plain`, `funny`, `status` and `preview`; a mode switch is session-only and never rewrites the file.

The bundled pool is deliberately generic work whimsy. The point of this extension is your own lines; see "Make it yours" below.

## Make it yours

The bundled lines above are deliberately vanilla. This extension exists to be configured: prepare your own set, drop it in `messages`, and have fun. Mine is 320 lines of isekai and programmer-anime nonsense:

```json
{
	"mode": "funny",
	"messages": [
		"Truck-kun is idling outside the repo, waiting for the next hotfix...",
		"Reincarnated into another world where CSS actually centers things...",
		"The demon lord reviewed my PR and left three comments...",
		"My cheat skill is writing commit messages nobody reads...",
		"The guild posted a quest: rename every variable to something meaningful...",
		"Leveling up by deleting dead code..."
	]
}
```

The file is plain text. ANSI escape sequences and control characters are stripped before a line reaches the terminal, and `messages` replaces the bundled pool completely rather than adding to it. Messages are UI-only: they appear in the working row and widgets, never in a request to the model.
