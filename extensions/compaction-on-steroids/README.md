# Compaction on steroids

A Pi extension that replaces Pi's compaction, turn-prefix, branch-summary and summarizer system prompts with a checkpoint format built for small local models. It keeps seven headings, strips model chatter, grounds paths against the summarized span, and falls back to a deterministic checkpoint when a chunked summary fails.

## Install

```bash
pi install npm:@rakshazi/compaction-on-steroids
```

Or install the whole set from git: `pi install git:github.com/rakshazi/pi-extensions`.

## Settings

```json
{
  "compaction": {
    "model": "llama-swap/lfm3-1.7b",
    "thinkingLevel": "off",
    "prompts": {
      "initial": "~/.pi/agent/prompts/compaction-initial.md",
      "update": "~/.pi/agent/prompts/compaction-update.md",
      "turnPrefix": "~/.pi/agent/prompts/compaction-turn-prefix.md",
      "system": "~/.pi/agent/prompts/summarizer-system.md"
    }
  },
  "branchSummary": {
    "prompts": {
      "summary": "~/.pi/agent/prompts/branch-summary.md"
    }
  }
}
```

The five prompt keys are `compaction.prompts.initial`, `compaction.prompts.update`, `compaction.prompts.turnPrefix`, `compaction.prompts.system` and `branchSummary.prompts.summary`.

## Resolution order

For every prompt type the extension tries a readable, non-empty file named in `settings.json`, then its bundled file under `prompts/`, then Pi's built-in prompt. The bundled files are `compaction-initial.md`, `compaction-update.md`, `compaction-turn-prefix.md` and `summarizer-system.md`. `branch-summary.md` is optional; without it the branch path uses Pi's built-in prompts.

## Path rules

`~/` expands to the home directory, absolute paths stay absolute, and relative paths resolve against the Pi agent directory (`~/.pi/agent` by default). Environment variables are left unexpanded.

## What each file replaces

Every file replaces only the instruction block. Pi keeps `<conversation>`, `<previous-summary>`, the file lists and the split-turn merge separator.

- `initial` replaces the initial compaction prompt.
- `update` replaces the iterative update prompt.
- `turnPrefix` replaces the split-turn prefix prompt.
- `branchSummary` replaces the `/tree` branch prompt.
- `system` replaces the summarizer system prompt.

Prompt files are read once at `session_start`. After editing a file, run `/reload` or start a new session before the next compaction.

## Output normalization

The bundled prompts define a seven-heading checkpoint: `Objective`, `Current state`, `Decisions that bind`, `Open work`, `Traps`, `Anchors`, `Handoff`. The extension normalizes every draft before Pi stores it:

- unwraps tool-call and thought containers, code fences, and text before the first heading
- accepts hash, bold, colon, dash-label and bullet headings, and normalizes heading levels
- keeps the first copy of each heading and drops later drafts and off-schema sections; a labeled bullet inside an existing section stays a bullet
- converts a prose Handoff into one bullet and caps every section
- caps checkpoint generation at 4000 tokens and turn-prefix generation at 1800 tokens
- drops prompt-instruction echoes from turn-prefix bullets
- retries once when the draft is missing sections or has fewer than three prefix bullets

Normalization turns on when the configured prompt contains all seven `## Heading` lines or the turn-prefix label. A custom prompt without that schema is passed through unchanged.

## Single-turn sessions

A session with one long user turn has no history before the cut, so Pi asks only for a turn-prefix summary. The extension promotes that turn prefix to the history, then runs the checkpoint prompt.

Above 80k serialized characters the history takes a rolling map-reduce path: text-only chunks of 20k characters, a first checkpoint, and an update for every later chunk. Tool calls and results stay out so the model summarizes the work instead of repeating it. Deterministic facts are merged into Current state and Anchors: last write, last command, test count, model id, most frequent local server URL and the last written files. A failed chunk keeps the previous checkpoint; if every chunk fails, a seven-heading checkpoint built from the facts is still returned.

A split turn whose prefix is unusually large gets the same treatment on demand: when the normal prefix call returns no bullets, the prefix is summarized in 20k chunks, the newest eight bullets are kept, and the final prefix summary is retried.

## Verification

Built and verified with the [model-lab methodology](https://rakshazi.me/blog/model-lab-skill/). Over 2,000 replay runs across real sessions, prompt variants and n=5 seeds; 477 unit tests. The checker gates on the seven headings, duplicate lines, leak phrases, anchor coverage, grounded paths, next action and finished work. In the final 30-run replay all 30 kept the seven headings with a real Handoff action, 0 duplicate lines and no leaks, 100% of paths were grounded, 28/30 had a matching next action, and 19/30 passed both the anchor and path gates. The single-turn map-reduce set passes 5/5.

## Model routing

`compaction.model` and `compaction.thinkingLevel` are used. When `compaction.model` is unset, the active model is used. Both settings are extension-defined and Pi ignores them, so removing this extension leaves them unused.

## Takeover

The extension takes over compaction when a slot exists for `initial`, `update`, `turnPrefix` or `system`, or when `compaction.model` or `compaction.thinkingLevel` is set. A bundled slot counts. `branchSummary` alone does not take over compaction; the tree hook handles it.

## Load order

As a local extension under `~/.pi/agent/extensions` it loads after npm packages. If it is installed as an npm package, list it after any other extension that handles `session_before_compact`, because the last non-cancel listener wins.

## Tests

```bash
node --test extensions/compaction-on-steroids/config.test.ts extensions/compaction-on-steroids/prompt.test.ts extensions/compaction-on-steroids/runner.test.ts extensions/compaction-on-steroids/sanitize.test.ts
```

## License

LGPL-3.0-or-later.
