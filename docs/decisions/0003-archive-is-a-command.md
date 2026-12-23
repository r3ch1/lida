# 0003. Archive is a command, and the archive stays visible

- Status: Accepted
- Date: 2026-12-23
- Affects: `lida archive`, `lida list`, `lida status`, `lida import`, `routines/fim-do-dia.md`

## Context

Finished tasks pile up in `tasks/`. The plan was to move those finished more than 30 days ago to `archive/<year>/`, but left open what triggers it and which commands still see an archived task.

Two things could go wrong. A source may keep listing an item long after it was finished here, and an import that ignored the archive would create it again as a new task. And `updated` is not the date a task was finished: `clean`, `note` and `import` change it too.

## Decision

- `lida archive` is its own command. `fim-do-dia` runs it after closing the day, without asking.
- Commands that take an id find the task wherever it is, and write it in place. Reopening an archived task moves it back to `tasks/`.
- `lida import` matches archived tasks too. A change at the source is reported as usual and the task stays archived.
- `lida list` shows archived tasks only with `--all`, marked `archived`. `--status done` alone leaves them out.
- A task that still has worktrees is not archived; the command says which ones to clean.
- The finish date comes from the log line that recorded it, with `updated` as the fallback. `lida stats` uses the same date.

## Alternatives

- **Archive inside `day close`.** One step less, but closing the day would move files nobody asked about, and it could not be run alone or with another number of days.
- **A `completed` field in the frontmatter.** Cleaner to read, but tasks already finished would not have it, and the log already holds the date.

## Consequences

- Each import and `stats` reads the whole archive. For one person's tasks that is cheap; if it stops being so, an index can come later.
- The finish date depends on the wording of two log lines, so changing them needs care with old tasks.
