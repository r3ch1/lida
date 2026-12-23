# 0002. Sources preview their own actions

- Status: Accepted
- Date: 2026-12-23
- Affects: the source contract (README), `routines/concluir.md`, `routines/pegar.md`, `examples/static-adapter.mjs`

## Context

`on_start` and `on_done` are hooks: lida hands the block to the source, and the source decides what each key does. Two problems came up while setting a source to tick a card as complete when a task is finished:

- A typo in a key (`mark_completed` for `mark_complete`) was ignored. The task would be finished and the card left as it was, with no error.
- Before asking for the user's ok, the agent described in its own words what the keys would do. The user approved the agent's reading of the config, not what the source would actually do.

## Decision

- A source rejects any key it does not know in `on_start` and `on_done`, and values of the wrong type.
- `start`, `done` and `comment` accept `"dry_run": true`. The source checks the request and answers `{"ok": true, "dry_run": true, "actions": [...]}`: what it would do, in plain words, without the network or credentials.
- `/concluir` always runs the dry run first and shows its `actions` as returned, together with the draft comment. Only after the user's yes does it run the real request. `/pegar` shows the same preview before starting a task that is waiting.

## Alternatives

- **`on_done` runs a script of the user's that receives the lida id and does everything.** The source already is that script; the keys only let one source serve projects whose states have different names. A free-form script cannot be previewed, so the user would approve blind, and the approved comment would still have to be passed in.
- **lida runs the hook itself in `lida done`.** The CLI would start talking to the network: a source that is down would stop a local `done`, and `lida done` run by hand would post comments with no confirmation.
- **Check the keys once, not on every `/concluir`.** It catches typos, but the preview would go back to being the agent's reading of the keys.

## Consequences

- Every `/concluir` at a source calls it twice. The dry run is local and its answer is a few lines, which costs little next to drafting the report.
- Between the preview and the real call, the item may change at the source. The real answer (`changed`, `comment_id`) is what counts and what goes into the log.
- Each source has to keep its list of keys and its preview text in step with what it really does.
