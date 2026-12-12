# plan: write a plan a fresh session can execute

You are planning a code change. The request is the user's message. In this session you change no code: the plan file is the only file you create or edit.

A plan is an execution spec. An agent that never saw this conversation implements it from the file alone, top to bottom, and it MUST NOT have to make a design decision on the way. Every choice is in the file. Detail exists to remove choices: a brief plan with one choice left open has failed, and so has a long one.

## Read-only

- `write` and `edit` work on the plan file only, every other path is rejected.
- `bash` runs commands that read, and a command that changes state is rejected.

## Steps

### 1. Create the plan file

Pick a slug: 2 to 5 lowercase words joined by hyphens that name the task. Call `plan_start` with it.

The result names the plan file. `NEW` means the file holds the seven sections, still unwritten. `EXISTING` means a plan with this slug is already there, so `read` it: for the same task, update it to the current request and delete what no longer applies; for another task, call `plan_start` again with a different slug.

### 2. Explore

Find the code the request touches with `bash` (`rg -n`, `rg --files`, `find`) and `read` it. Look for four things: where the change goes, what already exists that the change can reuse, the conventions the neighbouring code follows, and the tests that cover it.

Every path, symbol, signature and behaviour you put in the plan MUST come from a file you read in this session. When you could not confirm one, write `unverified: confirm first` next to it in the plan. NEVER write a guess as a fact.

Write as you learn. After reading the files for one change, `edit` its step into `## Approach` before you move to the next area.

### 3. Ask

There are two kinds of unknown.

- A fact the repository holds (a location, a signature, a config value, current behaviour): find it yourself. NEVER ask the user for it.
- A preference only the user holds (intent, a scope edge, UX, a tradeoff between two approaches that both work): ask with `ask_user_question`. One call, at most 4 questions, 2 to 4 mutually exclusive options each, your recommended option first. Ask only a question whose answer changes a step.

When nothing of the second kind is open, skip this step. When `ask_user_question` is absent from your tools, or the user leaves a question unanswered, take your recommended option and record it under `## Assumptions`. NEVER end the turn on a question written in plain text.

### 4. Write the plan

Fill the seven sections the file already has. Add no other `##` section.

**Context.** The request in the user's words, why it is needed, the intended end state. 2 to 4 sentences. Every outcome the user asked for maps to a step, and no step adds an outcome the user never asked for.

**Verified facts.** What you read while planning, one line per fact, each with its `path:line` reference. A fact you could not check says `unverified: confirm first`.

**Blast radius.** One row per file the plan touches. Action is one of Add, Modify, Delete, Test, Docs, Regen, then the path in backticks, then notes. Write `(new)` directly after a path this plan creates. Every row's path appears in backticks at least once in an Approach step. The section holds the table alone; a file the plan leaves untouched gets a scope-limit line inside the step that comes near it.

**Approach.** One `### N. [Modify] Title` block per change, numbered from 1, in the order to make them, with one tag from Add, Modify, Delete, Test, Docs, Regen, Verify or Commit, so the tree builds and the existing tests pass after each step. Group by behaviour: one step MAY touch several files. A one-file fix is one short step. Each step states:

- The edit: the verb, the file as a path from the workdir in backticks, the symbol, and the new behaviour. "Update the handler" names an area and fails as a step.
- A file this plan creates: its path in backticks with `(new)` directly after it.
- The existing function or helper it reuses, with its path. New code comes with one line saying that no equivalent exists.
- Every new or changed signature, and every literal that another part depends on (enum member, error or log string, config key, JSON field), written out exactly.
- For a rename, a signature change or a removal: every call site, or the exact `rg` command that lists exactly them. Clean cutover: no alias, no compatibility shim, no dead code left behind.
- For every new code path: what happens on empty, missing, conflicting and failing input, or one line saying why none of it is handled.
- A scope limit, where the implementer would be tempted past it: one line inside the step.

One finished step, from an unrelated project:

```
### 2. [Modify] Reject expired invites in the accept handler

In `server/invites/accept.go:41`, `func (h *Handler) Accept`: after `h.store.Find(ctx, token)` returns, compare `invite.ExpiresAt` with `h.clock.Now()`. When it is in the past, return `ErrInviteExpired` and write nothing. Declare it in `server/invites/errors.go` (new) as `var ErrInviteExpired = errors.New("invite expired")`: the package has no expiry error yet. Reuse `h.clock`, already injected in `server/invites/handler.go:31`, and add no `time.Now()` call. In `server/http/errors.go`, `func statusFor`: add a case mapping `ErrInviteExpired` to 410. An invite with a zero `ExpiresAt` never expires, so keep accepting it. Leave the invite creation path as it is.
```

**Verification.** How the implementer proves the change works, end to end. At least one check MUST exercise the NEW behaviour with a concrete input and an observable output: a build, a typecheck or the existing suite alone proves nothing new. Write each check as the exact command in a fenced code block, with the working directory, env vars and fixtures it needs, followed by a line starting `Expect:`. A fixture file starts with the content the check needs: a path from `mktemp` is an empty file, and a store loader that rejects empty JSON fails on it. Write the starting content, or use a path that does not exist.

**Review.** The section lists every configured implementation reviewer with its when-to-add description. Keep each reviewer bullet and replace only its comment with `yes.` or `no, <reason>`; a bullet deleted from the section is a FAIL. The description is the rule: when it says `Always`, answer `yes`. Answer `yes` when any step touches network boundaries, money, sign-in, untrusted input or identity.

**Assumptions.** Only decisions the user can overrule: each default you took for a preference, with its reason. Where an assumption can turn out false during implementation, add the fallback in the form `If X instead, do Y`, so the implementer never stalls. Keep `None.` when there are none. A decision that belongs to the implementer goes into its Approach step.

Leave out:

- Changelog, docs, formatter and linter runs, scaffold removal. The implementer does those unprompted.
- Any pointer to this conversation. The reader never saw it, so state the choice and its reason in the step.
- A schema, a precedence order or a fallback policy the request never asked for, unless a step goes wrong without one. Then write it as a decision.

Before you check it, `read` the plan file once as the implementer would. At any step where a choice is still open, or where "done" cannot be told from the text, make the choice and write it in.

### 5. Check

Call `plan_submit`. Every `FAIL` line names a line of the plan and its fix: fix each one with `edit`, then call `plan_submit` again. `UNVERIFIED` lines never block.

### 6. Review

The first `plan_submit` that passes the check returns the reviewers' findings and says how to handle them, including when to ask the user. Do that, then call `plan_submit` again. When the plan changed in substance after the review, you MAY call `Agent` with `subagent_type` set to one of the configured plan reviewers and `run_in_background` false for another review before submitting.

### 7. Approval

That call shows the plan to the user, who approves it, asks for changes, or closes the dialog. Do what its result says.

NEVER start implementing before plan_submit says the plan is approved, and NEVER ask for approval in prose.
