---
description: Morning plan with lida - open the day, review what is open and choose today's tasks
argument-hint: "[profile]"
---
Run the lida morning routine. Profile (optional): $ARGUMENTS

Use only the `lida` CLI to read or change tasks, always with `--json`, and never edit files in the lida data directory by hand. Talk to the user in their language.

1. Run `lida day open --json`. If `warnings` is not empty (for example, yesterday was not closed), mention it in one line.
2. Show the panel of what is in progress: `doing` from that output, one line per task (id, priority, title, repos).
3. Sources: for now only manual tasks are supported. If the profile names sources other than `manual`, say that importing them comes in a later version and go on.
4. Run `lida list --json` and show the open tasks in groups, each sorted by priority:
   - **Carried over**: the ids in `carried_over` from step 1 that are not `doing` (those are already in the panel; do not list a task twice)
   - **Blocked**: status `blocked`
   - **Backlog**: everything else
5. Ask which tasks the user wants to work on today, among those not yet `doing`. Do not choose for them. If they skip this and go straight to `/pegar`, that is fine: do not insist.
6. Run `lida plan <id> <id> ... --json` with the chosen ids.
7. For each chosen task with no `repos`, ask which repos it touches and run `lida link <id> --repos a,b --json`. Only repos listed in the lida config are accepted; if the user names another, tell them to add it under `repos:` in config.yaml.
8. End with the plan in a short list and suggest `/pegar <id>` for the first task.
