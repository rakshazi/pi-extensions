# Bundled prompts

This directory holds the bundled prompt files for `@rakshazi/compaction-on-steroids`.

| File | Prompt key | Replaces |
| --- | --- | --- |
| `compaction-initial.md` | `compaction.prompts.initial` | Pi's initial compaction prompt |
| `compaction-update.md` | `compaction.prompts.update` | Pi's iterative update compaction prompt |
| `compaction-turn-prefix.md` | `compaction.prompts.turnPrefix` | Pi's split-turn prefix prompt |
| `summarizer-system.md` | `compaction.prompts.system` | Pi's summarizer system prompt |

`branch-summary.md` is not bundled. The `/tree` branch prompt and its system prompt fall through to Pi's built-in pair.

A file named in `settings.json` wins over the bundled file of the same type. A missing bundled file falls through to Pi's built-in prompt for that type.

The four bundled prompts define the seven-heading checkpoint schema. When a configured prompt contains all seven headings (or the turn-prefix label), the extension normalizes the model output into that schema, caps generation, and retries once when the draft is incomplete. A prompt without the schema is left untouched.
