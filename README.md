# Pi Agent Extensions

> Details, explanations, and stories with bad jokes about why that even exists are on [rakshazi.me/blog/pi-extensions](https://rakshazi.me/blog/pi-extensions/).

This is my personal set of extensions for [Pi Agent](https://pi.dev), and it is "opinionated".
The thing is: over time I tried various harnesses, and approaches, so I got my own set of expectations and preferences
on how it should behave. Some of the extensions here are fifth or sixths iteration (due to migration from harness to harness), while others are brand new. You won't find in this repo anything *WOAH, mind-blowing!*, just a set of stuff that works exactly as I want it to.

You can use any extension as-is (though, mind requirements), but I bet you will find it more useful to fork them and modify for your own taste and approaches.

This is what I use daily.


## Installation

Install every extension at once from git:

```bash
pi install git:github.com/rakshazi/pi-extensions
```

Each extension is also its own npm package, installable alone once published:

```bash
pi install npm:@rakshazi/slop-guard
```

The package names are `@rakshazi/achievements`, `@rakshazi/comment-gate`, `@rakshazi/compaction-on-steroids`, `@rakshazi/nodion`, `@rakshazi/nosleep`, `@rakshazi/phantom-user`, `@rakshazi/plan-mode`, `@rakshazi/rulebooks`, `@rakshazi/schema-trim`, `@rakshazi/session-title`, `@rakshazi/simple-exa`, `@rakshazi/slop-guard`, `@rakshazi/tab-title`, `@rakshazi/today`, `@rakshazi/ttsr` and `@rakshazi/whimsical`.

## Publishing

Bump the version in `extensions/<name>/package.json`, commit, then run `./publish` from the repo root. Without arguments it publishes every workspace under `@rakshazi`, skips a version npm already has, and runs the tests first; `./publish slop-guard` publishes one, and `./publish --dry-run` shows what would go out. The npm token is read from `~/.pi/agent/extensions/.npm-token`, or from the file named by --token-file, or from a token in the environment.

## What's inside?

Small stuff:

- comment-gate: short comments
- nosleep: ban `sleep` > 30s for main context
- phantom-user: prevent hallucinated user messages
- schema-trim: replace bloated tool descriptions with your own
- slop-guard: ban annoying slop patterns
- tab-title: nice, state aware, animated terminal tab title
- today: tell the model today's date, and tell it again when the date changes
- simple-exa: just web search and fetch, with protection against injection attacks in untrusted input + fallback for things like Reddit
- whimsical: your own working messages, plain or JAPANEESINGU BIIMU

Pretty-specific stuff:

- session-title: automatically name your session title, calibrated to use with small 1-2b models. Works properly even with bare skill invocations and whatnot
- compaction-on-steroids: replace Pi's built-in compaction and summarization prompts with the ones tuned on small local models, plus allowing to swap model used for compaction. The 600k tokens in the several-days-old session now costs you only electricity when you run a 1.7b model (that works even without GPU) for compaction. Comes with auto-retry and repairs, sanitization, auto-promotion to a different compaction type when needed, batching and rollups, etc. Basically, you get the reliable compaction, and model doesn't matter much anymore.

In-context-learning stuff:

- rulebooks: basically path-scoped rules from other harnesses. When agent touches a file that matches a glob pattern, rulebook (a file from ~/.pi/agent/rules/something.md) contents attached to the tool result.
- ttsr: simplified port of OMP's [Time-Traveling Stream Rules](https://omp.sh/docs/ttsr). Same as rulebooks, but for specific regex/asp patterns. Don't want agent to ignore errors `resp, _ := http.Do()`? Add new `~/pi/agent/rules/stop-doing-that-shit.md` with regex, and once it tries to do it again, tool result with have attached rule reminder. Also works when you want to teach agent new language (or tooling) tricks.

Big stuff:

- achievements: 700 achievements and 77 roasts from your sessions, with a collection browser, unlock bands and cards, and legendary splash screens. Pure fun, absolutely useless.
- plan-mode: this is a tricky one. It is an opinionated plan mode that has the following algorithm: investigate & interview -> write plan -> review it with subagent -> propose plan. Then you decide to either implement it (new session or the current one), adjust, or save the plan file for later and exit. Has dependencies on subagents and a user interview tools, so check extension's README before using.
- nodion: [nodion.com](https://app.nodion.com/?ref=5ZBGCPCZ) inference provider integration, supporting coding-plan (subscription) only models (configurable)
