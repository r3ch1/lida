---
description: Finish a lida task - check the worktrees, draft the report and mark it done
argument-hint: "<task id>"
---
Finish the lida task: $ARGUMENTS

Use only the `lida` CLI to read or change tasks, always with `--json`. Talk to the user in their language.

1. If no id was given, run `lida list --status doing --json` and ask which one.
2. Run `lida show <id> --json`. For each item in `worktrees` that `exists`, check its `path` with `git status --porcelain` and `git log --oneline origin/HEAD..HEAD`. If there are uncommitted changes, show them and ask whether to go on anyway. Do not commit or push on your own.
3. Draft a short report from the task's Log and Notes and the branch commits: what was done, how it was checked, and what is left, if anything. If it will be sent to a source, draft it in the source's `language` (from `lida sources --json`; without one, in the user's language), even when talking to the user in another language.
4. If the task's `source` is not `manual` and that source is configured:
   - Find the source in `lida sources --json` and build the request: `{"op": "done", "source": <the source object>, "external_id": "<external_id>", "comment": "<draft text>"}`, with `"comment": null` if the user wants no comment.
   - Preview it first: the same request with `"dry_run": true` (for an adapter, write it to a temporary file and run `<adapter> < request.json`; for a skill, ask for its `done` dry run). It changes nothing. If it fails, for example with a key the source does not know, show the error and stop here: the config needs fixing.
   - Show the draft comment and the `actions` of the preview exactly as returned. Do not describe the `on_done` keys in your own words.
   - Only send it after the user says yes. If they edit the text, send their version exactly. Run the same request without `dry_run`.
   - If it fails, show the error, do not retry on your own, and ask whether to mark the task done locally anyway.
   - If the source returns a `url`, keep it for step 6.
   For a manual task, just show the report to the user.
5. Run `lida done <id> --json`. If `dirty` is not empty, repeat the warning.
6. If a comment was sent, record it: `lida note <id> "comment sent: <link or short summary>"`.
7. Mention that `lida clean <id>` removes the worktrees once the branch is merged (the branch itself is kept).
