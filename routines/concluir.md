---
description: Finish a lida task - check the worktrees, draft the report and mark it done
argument-hint: "<task id>"
---
Finish the lida task: $ARGUMENTS

Use only the `lida` CLI to read or change tasks, always with `--json`. Talk to the user in their language.

1. If no id was given, run `lida list --status doing --json` and ask which one.
2. Run `lida show <id> --json`. For each item in `worktrees` that `exists`, check its `path` with `git status --porcelain` and `git log --oneline origin/HEAD..HEAD`. If there are uncommitted changes, show them and ask whether to go on anyway. Do not commit or push on your own.
3. Draft a short report from the task's Log and Notes and the branch commits: what was done, how it was checked, and what is left, if anything.
4. If the task's `source` is not `manual` and that source is configured:
   - Show the draft comment and what the source's `on_done` will do there, key by key in plain words (for example "change the state to Ready For Testing", "tick the card as complete").
   - Only send it after the user says yes, with the text exactly as approved. Find the source in `lida sources --json`:
     - `kind: adapter`: write `{"op": "done", "source": <the source object>, "external_id": "<external_id>", "comment": "<approved text>"}` to a temporary file and run `<adapter> < request.json`. Use `"comment": null` if the user wants no comment.
     - `kind: skill`: run that skill's `done` operation with the `external_id`, the `on_done` and the approved text.
   - If it fails, show the error, do not retry on your own, and ask whether to mark the task done locally anyway.
   - If the source returns a `url`, keep it for step 6.
   For a manual task, just show the report to the user.
5. Run `lida done <id> --json`. If `dirty` is not empty, repeat the warning.
6. If a comment was sent, record it: `lida note <id> "comment sent: <link or short summary>"`.
7. Mention that `lida clean <id>` removes the worktrees once the branch is merged (the branch itself is kept).
