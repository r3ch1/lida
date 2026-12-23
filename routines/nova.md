---
description: Create a new lida task, manual or derived from another one
argument-hint: "\"title\" [--parent LD-x] [--repos a,b] [--priority 1-4]"
---
Create a lida task from: $ARGUMENTS

Use only the `lida` CLI, always with `--json`. Talk to the user in their language.

1. If there is no title, ask for one. If it came out of work on another task, ask whether to link it with `--parent <id>`.
2. If repos or priority (1 high to 4 low, default 3) are not clear, ask once; it is fine to leave repos empty.
3. Run `lida add "<title>" [--repos a,b] [--parent LD-x] [--priority n] [--context "text"] --json`.
4. Show the new id. The task stays local only. If it belongs to a configured source, ask whether the user also wants it created at the source; never create it there without a yes. What is created there (title, description) is written in the source's `language` (from `lida sources --json`; without one, in the user's language): show it before creating.
5. Ask whether it goes into today's plan; if so, run `lida plan <id> --json`.
