# today: the current date in the system prompt

Install with `pi install npm:@rakshazi/today`.

Pi sends the model no date. A model that needs one takes it from whatever tool output happens to show it, or makes one up. This extension appends one block to the system prompt:

```
<date>
Current date: 2026-03-09, Monday. It was set when this context started; a later date-change note in the conversation overrides it.
</date>
```

## When the date changes

The date is stored in the session as a `today` entry, so a resumed session sends the same prompt as before and keeps its cached prefix. The new date arrives as a note instead:

```
<date-change>
The date changed: today is 2026-03-10, Tuesday.
</date-change>
```

| Moment | Where the note goes |
|---|---|
| The next prompt of a session resumed on a later day | A message ahead of the prompt, stored in the session |
| A run that crosses midnight | The end of its next tool result |

Each change is announced once. After a compaction the cached prefix is gone anyway, so the next run moves the `<date>` block to the current date.

## Limits

- The date is the local date of the process that runs Pi. A container on UTC changes date at UTC midnight.
- A compaction and a midnight inside one run can drop the note until that run ends.
- No configuration. The wording is in `index.ts` and `date.ts`.
