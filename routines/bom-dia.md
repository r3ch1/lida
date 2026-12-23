---
description: Morning plan with lida - open the day, import from the sources, review what is open and choose today's tasks
argument-hint: "[profile]"
---
Run the lida morning routine. Profile (optional): $ARGUMENTS

Use only the `lida` CLI to read or change tasks, always with `--json`, and never edit files in the lida data directory by hand. Talk to the user in their language.

1. Run `lida day open --json`. If `warnings` is not empty (for example, yesterday was not closed), mention it in one line.
2. Show the panel of what is in progress: `doing` from that output, one line per task (id, priority, title, repos).
3. Import from the sources. Run `lida sources --profile <profile> --json` (without a profile, `lida sources --json`). For each source in the result, one at a time:
   - `kind: adapter`: write the request `{"op": "list", "source": <the source object>}` to a temporary file and run `<adapter> < request.json > list.json`. If the adapter exits with anything other than 0, the source failed, whatever it wrote to stdout: do not import it. Otherwise run `lida import list.json --source <id> --json`. Never pipe the adapter straight into `lida import`: the pipe hides the adapter's exit code, and a failed adapter that printed `[]` would report every task of the source as gone.
   - `kind: skill`: run that skill (or prompt) asking for its lida `list` output, with the source's `query`. Save the JSON it returns, exactly as returned, to a temporary file and run `lida import <file> --source <id> --json`. Do not fix, fill in or reshape the JSON yourself: if it is wrong, the import must reject it.
   - If the source fails or the import is rejected, say in one line that the source is unavailable, with the error, and go on with the next one. One source must never stop the routine.
   - Keep `new`, `changed`, `gone` and `warnings` of each import for step 4.
4. Run `lida list --json` and show the open tasks in groups, each sorted by priority, never listing a task twice:
   - **New**: the `new` tasks of step 3
   - **Changed at the source**: the `changed` tasks, each with its `changes` in short (`source_status: New -> In Progress`, `priority: 3 -> 1`, `title`...). If the status at the source now means the work is finished or no longer wanted while the task is still open here, or the other way round, ask which one is right; the local status changes only with `lida status`.
   - **No longer listed at the source**: the `gone` tasks. Ask, for each, whether it is done, dropped or should stay.
   - **Carried over**: the ids in `carried_over` from step 1 that are not `doing` (those are already in the panel)
   - **Blocked**: status `blocked`, each with its reason and the result of the check below. This group wins over the others: a blocked task is listed only here, with its changes at the source, if any.
   - **On hold at the source**: open tasks, not `doing`, whose `source_status` says the work is waiting (`On Hold`, `Waiting`, `Blocked`...), even if they are new or changed. Ask what each one waits for and offer to block it (see "Blocking a task" below). Do not offer them as work for today.
   - **Backlog**: everything else
   Mention any import `warnings` in one line.
   **Check each blocked task**, so that none is forgotten. Read it with `lida show <id> --json`: the reason is `blocked_reason` or, without one, the log; what it waits for is the most recent `Waiting for:` line of the log. Then, reading only:
   - Look at each thing it waits for, and at the task's own item at the source, for a new status or new comments since the last check (the last `checked:` line, or the day it was blocked). Use what is available: a skill that reads that source, `gh` for a pull request, or `git fetch` and the history of the target branch. If something cannot be checked, say so; never report it as "nothing new".
   - Say what changed and the next step it suggests, or "still blocked, waiting for X" in one line. A merged pull request does not prove a deploy: ask.
   - If the `review on` date has come, bring the task up even with nothing new, and ask whether to unblock it, set a new date or drop it.
   - If there is no `Waiting for:` line, ask what it waits for and record it.
   - When everything was checked, run `lida note <id> "checked: <result in short>"`.
   Never change the status of a blocked task on your own: suggest it, and run `lida status <id> <status> --json` only after a yes.
5. Ask which tasks the user wants to work on today, among those not yet `doing`, `blocked` or on hold. Do not choose for them. If they skip this and go straight to `/pegar`, that is fine: do not insist.
6. Run `lida plan <id> <id> ... --json` with the chosen ids.
7. For each chosen task with no `repos`, ask which repos it touches and run `lida link <id> --repos a,b --json`. Only repos listed in the lida config are accepted; if the user names another, tell them to add it under `repos:` in config.yaml.
8. End with the plan in a short list and suggest `/pegar <id>` for the first task.

## Blocking a task

Run `lida status <id> blocked --json` and then `lida note <id> "Waiting for: <item>; <item>; review on <YYYY-MM-DD>"`. Each item is something that can be checked, such as `azure 1234` or `PR fix/login -> main`. The review date is required: it brings the task back even if nothing else does. To change what a task waits for, add a new line; the most recent one counts.
