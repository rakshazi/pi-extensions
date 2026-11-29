# @SLUG@

Workdir: `@WORKDIR@`

## Context

<!-- The request in the user's words, why it is needed, the end state. 2 to 4 sentences. Delete this line. -->

## Approach

<!-- One "### N. Title" block per change, numbered from 1, in the order to make them. Delete this line. -->

## Verification

<!-- Per check: the exact command in a fenced code block, then a line starting "Expect:". Delete this line. -->

## Review

Run this after every Verification check passes and before reporting the work as done. For each reviewer marked `yes` below, call the `Agent` tool with that name as `subagent_type`, and this prompt: `Review the uncommitted changes in @WORKDIR@. They implement the plan in @PLAN@.` Call them in parallel. A review takes 10 minutes or more: wait for it.

The work is done only when every reviewer called has returned its verdict and every `P0` and `P1` finding is fixed or waived by the user.

- `reviewer`: yes.
- `security-reviewer`: <!-- Replace this comment with yes or no, a comma, and the reason. -->

## Assumptions

None.
