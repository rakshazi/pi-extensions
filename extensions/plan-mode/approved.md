Plan approved. Implement it now.

The full plan is below. The same text is in `{{PLAN_PATH}}`.
Execute the plan step by step with full tool access. You MUST verify each step before the next.
Read `{{PLAN_PATH}}` again only when this message is no longer in your context.
The plan decides what to build. The house rules decide how the code is written: when a `<rule-reminder>` conflicts with a literal in the plan, follow the rule, unless the plan names that rule and waives it with a reason.

<plan path="{{PLAN_PATH}}">
{{PLAN}}
</plan>

End your final message with the checks table: one row per Verification command and per reviewer call, `| Check | Command | Result |`. A check that did not run is `skipped: <reason>`; write `passed` only for a check that ran and passed.

When the plan text above is lost and the file cannot be read, report the exact path and the error. NEVER guess a step.
