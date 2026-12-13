# @SLUG@

Workdir: `@WORKDIR@`

## Context

<!-- Three lines: "Goal:" the end state, "Keep:" what must stay as it is, "Out of scope:" what the user's answers excluded. Delete this line. -->

## Verified facts

<!-- What you read while planning, one line per fact, with path:line references. A fact you could not check says "unverified: confirm first". Delete this line. -->

## Blast radius

<!-- One row per file this plan touches: Action is one of Add, Modify, Delete, Test, Docs, Regen, then the path in backticks, then notes. Put (new) right after a path this plan creates. Delete this line. -->

| Action | Path | Notes |
|---|---|---|

## Approach

<!-- One "### N. [Modify] Title" block per change, numbered from 1, in the order to make them, with Add, Modify, Delete, Test, Docs, Regen, Verify or Commit as the tag. Delete this line. -->

## Verification

<!-- Per check: the exact command in a fenced code block, then a line starting "Expect:". Delete this line. -->

## Review

Run this after every Verification check passes and before reporting the work as done. For each reviewer marked `yes` below, call the `Agent` tool with that name as `subagent_type`, and this prompt: `Review the uncommitted changes in @WORKDIR@. They implement the plan in @PLAN@.` Call them in parallel. A review takes 10 minutes or more: wait for it.

The work is done only when every reviewer called has returned its verdict and every `P0` and `P1` finding is fixed or waived by the user.

@REVIEWERS@

## Assumptions

None.
