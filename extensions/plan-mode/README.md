# plan-mode: plan a change, review it, approve it, implement it fresh

Install with `pi install npm:@rakshazi/plan-mode`.

The harness runs the planning procedure and the model fills in the plan. `/plan` locks the session to read-only work and one writable file, the plan. `plan_submit` checks the plan's structure, has the configured plan reviewers attack it, and then shows it to the user for approval. An approved plan is pasted whole into a new session, which implements it with full write access.

## Using it

```
/plan add a --json flag to the list command
```

- `/plan [task]` toggles plan mode. With a task, the task is sent as the first message. Toggling off keeps the plan file.
- `pi --plan` starts in plan mode. Only a real startup honours the flag; a session that `/implement` opens does not.
- `/implement [path]` implements a plan saved earlier. Without a path it takes the current plan. Typed into a session with no messages yet, it works there; anywhere else it opens a new session.

Plans live in `~/.pi/plans/<date>-<slug>.md` (`$PLAN_DIR` overrides the directory). A slug that already has a file reopens it.

## Intake

Before any plan file exists, the model reads what the request points to and sends one reply: how it understands each word of the request, the target, what must stay as it is, the choices it would make alone, and its questions. Every request gets this reply, and `plan_start` is refused until the user has answered it. A request with nothing open ends on `Questions: none. Reply "go", or correct any line above.`

What the user said then goes into the plan by the extension's hand:

- The request and every answer or later message are quoted at the top of `## Context`. `plan_submit` writes them again when the model changed or dropped them.
- The model's `Deciding myself` lines open `## Assumptions` as `- UNMARKED: <line>`. The model marks each `KEPT`, or `CHANGED` with the reason, and the checker fails a plan that still holds an unmarked one. A deleted line comes back.

## Settings

The optional `plan` object in `~/.pi/agent/settings.json`:

```json
"plan": {
  "plan_reviewers": ["plan-reviewer", "plan-reviewer-alt"],
  "imp_reviewers": {
    "reviewer": "Always. Any change that touches code.",
    "security-reviewer": "Add when the plan touches network boundaries, money, sign-in, untrusted input or identity.",
    "ui-reviewer": "Add when the planned changes include UI or UX work."
  }
}
```

- Both keys are optional.
- `plan_reviewers` defaults to `["plan-reviewer"]`; `imp_reviewers` defaults to the `reviewer` and `security-reviewer` entries above.
- An empty `plan_reviewers` skips plan review.
- Each `imp_reviewers` entry renders into the plan's Review section, with its description in the comment the planner replaces.
- Every configured name must match an agent file.

## Requirements

Three tools come from other Pi packages. All are optional, and plan mode degrades without them:

| Tool | Package | Without it |
|---|---|---|
| `Agent` | `npm:@tintinweb/pi-subagents` | No review runs. The approval dialog shows `Review: skipped, no Agent tool`. |
| `get_subagent_result` | `npm:@tintinweb/pi-subagents` | Plan review is skipped and the dialog reads `skipped, no get_subagent_result tool`. |
| `ask_user_question` | `npm:@juicesharp/rpiv-ask-user-question` | The model writes its questions into the reply and ends the turn, and the user answers in chat. A "do not build" finding leaves the plan as it is, and the user sees the verdict in the dialog. |

The review needs the agent definitions named in your settings, which this repository does not ship. The pi-subagents README says where they live.

- `plan-reviewer` and `plan-reviewer-alt` review the plan. Both need a line starting `Verdict:`, parsed the same way: the dialog title quotes it after the agent name, and a reply without one is `no verdict line` for that agent. A call that fails, a missing definition included, shows as `failed`.
- `reviewer` and `security-reviewer` review the finished change. The plan template tells the implementing session to call them.

## What the model gets

Two tools, active only in plan mode:

| Tool | Does |
|---|---|
| `plan_start {slug}` | Refused until the user has answered the intake reply. Then it creates the plan file from `template.md`, or reopens the existing one for that slug, and writes the user's words and the intake decisions into it. That file becomes the only writable path. |
| `plan_submit` | Runs the checker. With failures it returns them. The first passing call runs every configured plan reviewer in parallel in the background, gathers each result, and returns the findings. The next one opens the approval dialog, whose title lists each verdict. |

While plan mode is on:

- `write` and `edit` are blocked on every path except the plan file.
- `bash` commands matching the upstream destructive list are blocked: `rm`, `mv`, `>`, `git commit` and the rest. The list has no `/i` flag, so `rg -n Shutdown` passes.
- The first user message gets `prompt.md` as a hidden custom message, injected again after compaction.
- Every model request ends with a one-line reminder: before a plan file exists it points at the intake reply, afterwards it names the writable file.

A reviewer finding marked P0 that says "do not build" goes to the user through `ask_user_question` with three options: rework, keep, drop. The model does not settle it itself.

## Approval dialog

Title: `Plan: <file> | Review: <verdict> | Unverified: <n>`.

Under the TUI the dialog is a panel with the title, the five actions and, when at least two usable models exist, a model chip below the actions. Left and right cycle the chip through the models. `m` opens the `Model that executes the plan` radio menu (`●` selected, `○` unselected), Enter selects the highlighted model and returns to the actions, Esc backs out of the menu, and Esc at the panel closes it. Enter on the actions selects the highlighted action. Under RPC the dialog stays a `select`: with at least two usable models the title gains ` | Model: <label>`, an extra `Change model...` row opens the model list, and Esc in that submenu returns to the approval list while Esc in the approval list closes the dialog.

The model list starts with the configured `defaultProvider`/`defaultModel` marked ` (default)`, followed by `ctx.scopedModels` in `enabledModels` order with duplicates removed. When `ctx.scopedModels` is empty and `enabledModels` has entries, no additional candidates are added; when `enabledModels` is unset or empty, `ctx.modelRegistry.getAvailable()` supplies the candidates. The default is preselected when it is usable, otherwise the first usable model is preselected. With one usable model the chip stays hidden and that model is still applied to both approve choices; with no usable models the old model behavior stays. A failed `pi.setModel` for Approve and implement here notifies and keeps the TUI dialog open on the same model; in the replacement session for Approve and implement in new session it warns and leaves that session's default model in place.

The selected model applies only to the two approve choices. Save plan and exit and manual `/implement` stay unchanged, and `settings.json` defaults are never rewritten. `pi.setModel` records the switch in session history like `/model`; switching to a different model follows Pi's normal thinking-level rules, and an explicit `:level` suffix from a scoped model pattern is applied with `pi.setThinkingLevel`.

| Choice | Effect |
|---|---|
| Approve and implement in new session | After the run settles, `/implement` opens a new session named `<planning session name> (imp)` whose first message is `approved.md` with the whole plan. The old session stays locked. |
| Approve and implement here | Plan mode ends and the same session implements. |
| Refine | The user types what should change; the model edits and submits again. |
| Save plan and exit | pi quits; the path is shown for a later `/implement`. |
| Open plan in editor | Edit the file in place, then the dialog returns. |

Esc closes the dialog and leaves plan mode on. Under `pi -p` there is no dialog, and a plan takes two runs. The first ends on the intake reply. The second, `pi -p --continue "<your answer>"`, writes the plan, and `plan_submit` ends it with `Plan ready: <path>` and `Review: <verdict>`.

The implementing session follows the plan for what to build and the house rules for how to write it. When a ttsr `<rule-reminder>` conflicts with a literal in the plan, the rule wins unless the plan names it and waives it with a reason.

## Layout

| Path | Purpose |
|---|---|
| `index.ts` | State, tools, commands, hooks, the dialog and the session handoff |
| `gate.ts` | Bash blocklist and plan-path resolution; pure, `node:` imports only |
| `check.ts` | Plan file creation and the plan checker; pure, `node:` imports only |
| `config.ts` | Settings resolution and defaults; pure, `node:` imports only |
| `models.ts` | Implementation model choices and labels from settings, scoped models and the registry; pure, no imports |
| `approval.ts` | Approval constants, key state machine and panel renderer; pure, imports `models.ts` only |
| `panel.ts` | Pi TUI component for the approval panel and its key mapping |
| `request.ts` | The quoted request block and the intake decisions in the plan file; pure, no imports |
| `config.test.ts`, `gate.test.ts`, `check.test.ts`, `request.test.ts`, `models.test.ts`, `approval.test.ts` | `node:test` suites |
| `template.md` | The plan skeleton |
| `prompt.md` | Plan-mode instructions for the model |
| `approved.md` | The message that starts implementation |

`check.test.ts` pins every checker message and the order they come out in.

## How the handoff works

A tool cannot open a session, since `newSession` exists only on command contexts. The dialog records the choice and ends the turn with `terminate: true`. An `agent_settled` handler then sends `/implement <path>` as a command. The command builds the message before switching, and after the switch it sends only through the replacement context, because the old `pi` and `ctx` are stale. The session title and chosen implementation model cross the switch together on `globalThis`, since pi loads extensions per session with no module cache.

Exactly-once guards: `plan_submit` runs sequentially within a tool batch. Once a handoff is queued, or plan mode has ended, it refuses to open a dialog. An Esc on the run after approval cancels the queued session and prints the `/implement` command to run instead.

## Tests

```sh
cd ~/.pi/agent/extensions/plan-mode && node --test
```

The plain Node suites cover `gate.ts`, `check.ts`, `config.ts`, `request.ts`, `models.ts` and `approval.ts`. `index.ts` and `panel.ts` import pi packages, which a plain Node run does not have; they need the TUI or headless runs. `index.ts` is covered by two headless runs: `pi -p` started with `--plan`, then `pi -p --continue` with the answer, ending in `Plan ready` with a real verdict. The dialog, model panel, editor and new-session paths need the TUI.

## Limits

- The bash gate is a tripwire for a model that forgets it is planning; the sandbox is the isolation. `sed -i`, `go run`, `gofmt -w` and a subagent with write tools all get through.
- Lowercase command words inside an unquoted search still block: `rg -n touch`. A path segment named like a command does too (`ls internal/cp/`), as do `git stash list` and `git tag -l`.
- ttsr reminders ride on `write` and `edit` results, and plan mode writes one Markdown file, so the planner rarely sees them. The rule-wins sentence above is what reconciles a plan with them at implementation time.
- `Open plan in editor` writes the edited text without re-running the checker or the reviewer.
- The quoted request is the first message sent after plan mode was entered. When the task was described before `/plan`, the quote holds only what came after it.
- The quote holds each message as pi hands it to the model: a skill or prompt template shows up expanded. A message another extension sends, or one typed while the model is still running, is missing from it.
- `KEPT` is the model's word. The checker sees that every intake decision is marked and cannot see whether a step contradicts one.
- After `Save plan and exit`, the path survives only in the transcript; `ls -t ~/.pi/plans | head -1` finds it.
- A reviewer that fails is named `failed` in the dialog title and its result is left unreviewed; without `get_subagent_result` no review runs.
- The model list comes from the session's scoped snapshot and RPC mode uses select rows for model switching.
