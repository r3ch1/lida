---
description: Pick up or resume a lida task - create its branch and worktrees (or return to them) and show where to work
argument-hint: "<task id>"
---
Pick up or resume the lida task: $ARGUMENTS

This is also the routine for going back to a task already in progress ("back to the README task").

Use only the `lida` CLI to read or change tasks, always with `--json`. Talk to the user in their language.

1. The argument may be an id or a description ("the school-api task"). For a description, find the task in `lida list --json`; if more than one matches, ask. If nothing was given, run `lida list --status today,doing --json`, show the list and ask which one.
   Then check whether it is waiting: read it with `lida show <id> --json` and, if its `source` is not `manual`, read its current status at the source with the `list` operation (see `bom-dia`, but do not import; if it fails, use `source_status` and say so). If the task is `blocked`, or the status at the source says the work is waiting (`On Hold`, `Waiting`, `Blocked`...), stop before changing anything: show the reason (`blocked_reason` or the log), what it waits for and what step 3 would do at the source (the `actions` of a `start` with `"dry_run": true`), and ask whether to start it anyway. Go on only after a yes.
2. If the task is already `doing`, this is a resume: run `lida switch <id> --json` (it logs "resumed", which the time tracking relies on), skip to step 4 and show `uncommitted` for each worktree. Otherwise run `lida start <id> --json`. Other tasks in progress stay in progress: several tasks can be in `doing` at once.
   - If it fails because the task has no repos, ask which repos it touches, run `lida link <id> --repos a,b --json` and then `lida start <id> --json` again.
   - If it fails for one repo, show the error as is. Running `lida start` again after fixing it is safe.
3. If the task's `source` is not `manual` and this is a new start (not a resume), move the item at the source. Find the source in `lida sources --json`.
   - `kind: adapter`: write `{"op": "start", "source": <the source object>, "external_id": "<external_id>"}` to a temporary file and run `<adapter> < request.json`.
   - `kind: skill`: run that skill's `start` operation with the `external_id` and the source's `on_start`.
   Except for a waiting task (step 1), this needs no confirmation: it only applies `on_start`, which is predictable and easy to undo. On success, run `lida note <id> "moved to <on_start> at <source>"`. If it fails, show the error and go on: the local task is already started.
4. Show the task: title, branch, the task folder (`task_dir`), the path of each worktree, and the Context section (`lida show <id> --json`, field `body`).
5. Tell the user where to work: open the agent in the task folder (`task_dir`), which holds one worktree per repo, or in a single worktree when the task has one repo. Do not change the main checkout of any repo.
6. While working, record decisions and findings with `lida note <id> "text"`.
