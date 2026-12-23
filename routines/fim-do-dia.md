---
description: End of day with lida - review progress, decide what continues and close the day
argument-hint: ""
---
Run the lida end-of-day routine.

Use only the `lida` CLI to read or change tasks, always with `--json`. Talk to the user in their language.

1. Run `lida list --status today,doing,blocked --json` and `lida list --status done --json`. Show three groups: done today (status `done` with `updated` today), in progress (`today` and `doing`) and blocked.
2. For each task in progress, ask whether it continues tomorrow.
   - If not, ask what happens to it: back to the backlog (`lida status <id> backlog`), blocked (`lida status <id> blocked` plus `lida note <id> "Waiting for: <item>; <item>; review on <YYYY-MM-DD>"`, which `bom-dia` checks every morning) or dropped (`lida status <id> dropped`).
   - If its `source` is not `manual`, ask whether to post a progress comment at the source. Draft it from the task log, in the source's `language` (from `lida sources --json`; without one, in the user's language), and only send it after the user approves the text: for an adapter, the request is `{"op": "comment", "source": <the source object from lida sources --json>, "external_id": "<external_id>", "comment": "<approved text>"}`; for a skill, its `comment` operation. The operation is optional: if the source does not support it, say so. On success, `lida note <id> "progress comment sent: <url or short summary>"`.
3. Ask for one or two lines about the day (optional) and run `lida day close --summary "<text>" --json` with the user's words exactly as given: do not rewrite, expand or translate them. If they give none, leave `--summary` out.
4. Show the result: done, continues and blocked.
5. For done tasks whose worktrees still exist, suggest `lida clean <id>` once the branch is merged. Do not run it without a yes.
