# achievements

Achievements for Pi. Pure fun, absolute useless otherwise. It watches your interactive sessions (prompts, tool calls, turns, compactions, forks, model switches) and unlocks 700 achievements plus 77 roasts. Most are visible, some only show a clue, and a few stay secret until you earn them.

## Screenshots

Unlock bands by rarity:

| Common | Rare |
|---|---|
| ![Common unlock band](screenshots/common.png) | ![Rare unlock band](screenshots/rare.png) |
| **Epic** | **Legendary** |
| ![Epic unlock band](screenshots/epic.png) | ![Legendary unlock band](screenshots/legendary.png) |
| **Roast** | |
| ![Roast band](screenshots/roast.png) | |

The legendary full-screen splash, shown once the editor is empty:

![Legendary full-screen splash](screenshots/legendary-splash.png)

## Install

```sh
pi install npm:@rakshazi/achievements
```

Or install the whole set from git: `pi install git:github.com/rakshazi/pi-extensions`.

Or drop the directory at `~/.pi/agent/extensions/achievements` and Pi discovers it at the next start.

Note: expect to get first ~100 achievements in a single session, as they are given for all kind of stuff you (or agent) do.

- An unlock flashes a band above the editor, styled by rarity, and leaves a card in the session.
- A legendary takes over the screen once the editor is empty. Enter or Esc closes it.
- The footer pill shows `🏆 n/700`.
- `/achievements` opens the collection: Tab or ←/→ switches categories, ↑/↓ moves, Esc or q closes.
- `/achievements demo <common|rare|epic|legendary|roast>` previews a celebration with a sample entry (see [Demo](#demo)).

## Demo

Preview any tier with a sample entry:

```sh
/achievements demo common
/achievements demo rare
/achievements demo epic
/achievements demo legendary
/achievements demo roast
```

| Tier | Demo command | Sample entry | What appears |
|---|---|---|---|
| Common | `/achievements demo common` | **Sample Common** - What a common unlock looks like. | Green unlock band, held for 5 seconds. |
| Rare | `/achievements demo rare` | **Sample Rare** - What a rare unlock looks like. | Blue unlock band with the rehearsal flavor line, held for 7 seconds. |
| Epic | `/achievements demo epic` | **Sample Epic** - What an epic unlock looks like. | Purple band with sparkles and the flavor line, held for 9 seconds. |
| Legendary | `/achievements demo legendary` | **Sample Legendary** - What a legendary unlock looks like. | Orange band plus the full-screen trophy splash once the editor is empty. |
| Roast | `/achievements demo roast` | **Sample Roast** - What a roast looks like. | Pink `ROASTED` band with the flavor line, held for 6 seconds. |

The flavor line in every non-common demo is "This one is only a rehearsal. The real ones are hiding." Demo entries live outside the catalog, so previews never reveal a real achievement.

## Settings

In `~/.pi/agent/settings.json`:

```json
{ "achievements": { "enabled": true, "roasts": true, "tellAgent": true } }
```

- `enabled: false` turns tracking off.
- `roasts: false` stops roasts from unlocking and hides their tab.
- `tellAgent: false` stops the short note that tells the agent about an unlock, so it no longer reacts to them in its next reply. The six Meta entries about notes and the agent's reactions then stay locked, and so does the complete set.

## Privacy

Only counters, unlock times and a few timestamps go to disk, in `~/.pi/agent/achievements/state.sqlite`. Prompt text, commands, file paths and tool output are never stored.

Some achievements read more than tool calls: your prompts, the `!` commands you run yourself, the agent's replies, and the text it writes into files (a hardcoded password earns a roast). That text is matched in memory while the event is handled and then dropped; of the agent's thinking only the length is counted. Only the resulting counters reach the file.

## Reset

```sh
rm -r ~/.pi/agent/achievements
```

## Limits

- Tracking runs in the TUI only. Print, json and rpc sessions record nothing.
- Time of day is the process clock, so a container running on UTC changes the day at UTC midnight.
- Session progress survives `/reload` and resets when Pi restarts.
- A test, lint or build command only counts when its outcome is clear. Piped commands without a recognisable summary count as nothing.
- A smoke run of Pi against the same state dir can show (and so use up) a celebration that was still waiting to be seen.
- In a 256-colour terminal the rarity colours are approximate. Set `"terminal": { "trueColor": true }` in the settings for the real ones.

## Tests

```sh
node --test "test/*.test.ts"
python3 test/tui-smoke.py --type '/achievements' --expect 'Achievements \d+/700 · Roasts \d+/77'
```
