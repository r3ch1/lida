# 0001. Check blocked tasks every morning

- Status: Accepted
- Date: 2026-12-23
- Affects: `routines/bom-dia.md`, `routines/pegar.md`, `routines/fim-do-dia.md`

## Context

Found in daily use. A task was `On Hold` at the source because its fix was waiting for a test, a deploy and some days of measurement. `bom-dia` listed it among the new tasks, and `pegar` started it and moved the item to `In Progress` at the source without asking.

Marking it `blocked` showed the opposite problem: nothing would bring it back. The import only notices changes to the title, link, priority, status and description of the task's own item, and what unblocks a task is often somewhere else: another item, a pull request, a deploy.

## Decision

- A blocked task has a log line saying what it waits for, with a review date: `Waiting for: azure 1234; PR fix/login -> main; review on 2027-01-06`.
- `bom-dia` checks those things, reading only, and reports what changed. On the review date the task comes up even with nothing new.
- The agent suggests, the user decides: a task never leaves `blocked` on its own.
- `pegar` asks before starting a task that is blocked, or on hold at the source.
- `bom-dia` shows tasks on hold at the source in their own group, not as work for today.

## Alternatives

- **Unblock automatically when the item changes.** A merged pull request does not prove a deploy, and a new comment may mean nothing.
- **Map `On Hold` to `blocked` in the import.** The local status belongs to the user, and status names vary per project.
- **New fields in the frontmatter (`waiting_for`, `review_on`) and a CLI command.** Probably the right end state, but the format should prove itself in use first. A log line needs no code.

## Consequences

- The morning routine takes longer with each blocked task.
- The check depends on what the agent can read: the source contract has no operation to read one item with its comments. A `get` operation would solve it.
- The format is a convention that the CLI does not validate. If it holds up, move it to the frontmatter.
