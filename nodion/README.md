# nodion: Nodion's models in Pi

Nodion runs an OpenAI-compatible gateway at `https://api.nodion.ai/v1`. This extension registers it as a Pi provider, fills the catalog from the live model list, and can narrow the picker to the models Nodion marks as coding-plan compatible.

## Auth

`/login nodion` stores an API key in Pi's active credential store. `NODION_AI_KEY` also configures the provider without a stored key.

The catalog call needs no key, but it sends a configured one anyway: a `models.json` base URL can point at a gateway that does.

## Models

The catalog is read from `GET /v1/models` at interactive startup and persisted in `models-store.json`, so print mode, `pi --list-models` and an offline start use the last fetch.

- Only `kind: "chat"` entries are registered; the endpoint also lists `decision` and `embeddings` models.
- A model with `is_ready: false` is skipped, because Nodion reports no healthy route for it right now, and joins the catalog again once a fetch reports it ready.
- Prices arrive as USD-per-token decimal strings and are shown as USD per million tokens. Cache reads and writes keep their own rates; a model without a published cache price bills cache traffic at zero.
- `max_images` becomes the per-message image limit.
- Thinking levels come from `reasoning_efforts`. A model that lists no stages keeps `medium` as its model default and offers no other level. A model that lists stages offers `off` only when Nodion accepts `"none"`, since an effort outside the list is rejected.

## Coding plan only

Add this to the global `settings.json` (`~/.pi/agent/settings.json`):

```json
"nodion": {
  "coding_plan_only": true
}
```

Then `/model` and `pi --list-models` show only models whose catalog entry has `coding_plan: true`. Without the key, every chat model shows.

The value is read when the extension loads, so `/reload` or a new session applies an edit. A `nodion` section that is not an object, or a `coding_plan_only` that is not a boolean, falls back to every model and shows a warning at session start.

## Refresh

Interactive startup refreshes the catalog. `/model <term>` refreshes when the term does not match a cached model id, and a plain `/model` opens the picker on the persisted list. There is no refresh command: start a new session to see a newly added model in the plain list.

## Behind a gateway

A `providers.nodion.baseUrl` entry in `models.json` points both chat requests and the catalog request at a compatible endpoint.

## Tests

```bash
cd ~/.pi/agent/extensions/nodion && node --test catalog.test.ts options.test.ts
```
