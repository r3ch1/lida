# Decisions

Why lida works the way it does: one short file per decision, numbered in order. Decisions made before 2026-12-23 are in [docs/plano.md](../plano.md), in Portuguese.

| # | Decision | Status | Date |
| --- | --- | --- | --- |
| [0001](0001-check-blocked-tasks-every-morning.md) | Check blocked tasks every morning | Accepted | 2026-12-23 |
| [0002](0002-sources-preview-their-own-actions.md) | Sources preview their own actions | Accepted | 2026-12-23 |
| [0003](0003-archive-is-a-command.md) | Archive is a command, and the archive stays visible | Accepted | 2026-12-23 |

## When to write one

When a change alters how a routine, the CLI or the source contract behaves, and someone could later ask "why is it like this?". Problems found in daily use are the usual origin. Fixes, wording and refactors only need a good commit message.

## Format

Copy the last file and keep the sections: **Context** (what happened, what was wrong), **Decision**, **Alternatives** (and why not), **Consequences** (including what is still missing). Half a page is enough.

An accepted decision is not rewritten. To change it, write a new one and mark the old one as `Superseded by NNNN`.

This repo has a remote: describe the problem in general terms, with no client names, ticket numbers or internal links.
