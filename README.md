# lida

A local-first personal backlog for working with AI coding agents: Claude Code, Codex, Gemini CLI, Cursor, or any agent that can run a shell command. It pulls tasks from sources such as Azure DevOps and Trello, gives each task its own branch and worktree across every repo it touches, and reports status back to the source.

*Lida* is Brazilian Portuguese for the daily work on a farm. "Vou pra lida" means "off to work".

> **Status:** early. The core of all five phases is in place; what is left is mostly validation in real use. See the [roadmap](#roadmap).

## How it works

- **Tasks are markdown files** with YAML frontmatter, one per file, in a local git repo (`~/lida`). You can read and edit them by hand, and every change is a commit, so the git history is the audit trail.
- **The `lida` CLI is the only writer.** It changes task files and runs git, and every command takes `--json` so an agent can read its output.
- **Agent-agnostic by design.** Routines (morning plan, pick up a task, finish a task, end of day) are plain-text instructions that any agent can follow, installed in each agent's own format: skills or slash commands, prompts, `AGENTS.md`. Switching agents changes nothing in your data or the CLI.
- **Bring your own sources.** lida ships no integrations. Each source in the config points to your own skill or executable, kept outside this repo, so it can hold whatever it needs (org names, credentials, client rules). The only contract is the output: tasks in a fixed JSON format, validated by `lida import` against a published [JSON Schema](schema/import.schema.json).
- **Parallel work is the point.** Several tasks can be in progress at once. Each one has the same branch name in every repo it touches, each in its own worktree, so your main checkouts are never disturbed.

## Install

Requires Node 22.18+, which runs TypeScript directly, so there is no build step.

```sh
npm install
npm link          # puts `lida` on your PATH
lida init         # creates ~/lida (or $LIDA_HOME)
```

## Usage

```sh
lida day open                     # start the day, see what was left unfinished
lida add "Fix rounding in the statement" --repos api,web --priority 2
lida plan 1                       # put it in today's plan
lida start 1                      # branch feat/LD-0001-... and a worktree in api and web
lida note 1 "rounding happens before the currency conversion"
lida switch 2                     # jump to another task in progress
lida done 1
lida day close --summary "Rounding fixed, PR open."
lida clean 1                      # after the merge: remove the worktrees, keep the branch
```

| Command | What it does |
| --- | --- |
| `lida init` | Create the data directory, an example `config.yaml` and the git repo |
| `lida add "title" [--repos a,b] [--parent LD-x] [--priority 1-4] [--context "text"]` | Create a manual task |
| `lida list [--status s,s] [--source s] [--repo r] [--all]` | List tasks (open ones by default), sorted by priority. `--all` adds finished and archived ones. In `--json`, finished tasks carry the date in `finished` |
| `lida list --stale [--days n]` | List finished tasks whose worktrees are still on disk, and tasks in progress with no activity (in lida or in commits) for `n` days, 7 by default |
| `lida show <id>` | Show a task |
| `lida status <id> <status>` | Change status: `backlog`, `today`, `doing`, `blocked`, `done`, `dropped` |
| `lida note <id> "text"` | Append a line to the task log |
| `lida done <id>` | Mark as done and warn about worktrees with uncommitted changes |
| `lida plan <id...>` | Put tasks in today's plan (status `today`) |
| `lida start <id> [--base ref]` | Create the task's branch and a worktree in each of its repos, and set status `doing`. Safe to run again |
| `lida switch <id>` | Show the branch, worktrees and context of a task in progress, and log "resumed" |
| `lida link <id> --repos a,b` | Add repos to a task; creates their worktrees right away if it is in progress |
| `lida clean <id> [--force]` | Remove the worktrees of a done or dropped task, keeping the branch |
| `lida day open` | Open today's file and list what was carried over |
| `lida day close [--summary "text"]` | Record what was done, what continues and what is blocked |
| `lida archive [--days n]` | Move tasks finished more than `n` days ago (30 by default) to `archive/<year>/`. Tasks that still have worktrees are kept |
| `lida stats [--weeks n]` | Count the tasks done per week, for the last `n` weeks (8 by default) |
| `lida sources [--profile p]` | List the configured sources, all or those of a profile |
| `lida import <file.json \| -> [--source s]` | Create or update tasks from a source's output (`-` reads stdin) |
| `lida schema` | Print the JSON Schema of the import format |

Ids can be written as `LD-0042`, `ld-42` or just `42`.

### Branches and worktrees

A task has one branch name (`branch_pattern`, default `feat/{id}-{slug}`) used in every repo it touches, each in its own worktree. The worktrees of a task share one folder, `{worktrees_dir}/{id}/{repo}`, so an agent opened in `{worktrees_dir}/{id}` sees every repo of the task. Your main checkouts are never touched, and several tasks can be in progress at once.

`lida start` fetches `origin`, then reuses the branch if it already exists locally or on `origin`; otherwise it cuts the branch from `origin`'s default branch (or `--base`). Ignored files a worktree needs, such as `.env`, can be copied from the main checkout:

```yaml
repos:
  web: ~/code/web
  api: { path: ~/code/api, copy: [.env, .claude/settings.local.json] }
worktrees_dir: ~/code/.worktrees
```

On WSL, keep repos and worktrees on the Linux filesystem (`~/code`), not under `/mnt/c`: git is very slow on the Windows disk.

### Sources

lida ships no integrations. A source is a block in `config.yaml` that points to something of yours, outside this repo:

```yaml
profiles:
  work: [azure-work, manual]
sources:
  - id: azure-work
    adapter: ~/bin/azure-tasks        # an executable, or:
    # skill: my-azure-skill           # a skill or prompt your agent runs
    query: { assigned_to: me, states: [New, Active] }
    on_start: { status: Active }
    on_done:  { status: Resolved, comment: true }
    language: en                      # comments written at this source are in English
```

Everything in the block reaches the source as is, so it can carry its own settings (a map from area to repos, for example). `on_start` and `on_done` work as hooks: lida does not read them, it hands them to the source on `start` and `done`, and the source decides what each key does (change a state, move a card to a list, tick it as complete...). To change what happens when a task starts or ends, change the block, not lida. Each source documents the keys it accepts and must reject any other, so a typo fails instead of being ignored. States such as `Active` vary per project, which is why they live in the config and not in the code.

`language` is the one key lida itself reads from the block: the routines draft everything that goes to the source (comments, titles of items created there) in that language, while they keep talking to you in yours. Without it, they use the language of the conversation. One project may want comments in English and another in Portuguese.

A source answers three operations, plus an optional fourth. An **adapter** reads one JSON request on stdin and writes JSON on stdout; on failure it exits non-zero with the reason on stderr. `source` is the source's block, as `lida sources --json` prints it:

| Request (stdin) | Response (stdout) |
| --- | --- |
| `{"op": "list", "source": {...}}` | An array of tasks in the [import format](schema/import.schema.json) |
| `{"op": "start", "source": {...}, "external_id": "1234"}` | `{"ok": true}`, after applying `on_start` |
| `{"op": "done", "source": {...}, "external_id": "1234", "comment": "text or null"}` | `{"ok": true, "url": "link to the comment"}`, after applying `on_done` |
| `{"op": "comment", "source": {...}, "external_id": "1234", "comment": "text"}` (optional) | `{"ok": true, "url": "link to the comment"}`, with no status change. Used for progress notes at the end of the day |

`start`, `done` and `comment` also accept `"dry_run": true`. The source then checks the request and its keys and answers `{"ok": true, "dry_run": true, "actions": ["comment on the card", "tick the card as complete"]}`, in plain words, without touching the network. `/concluir` shows that list before asking for your ok, so what you approve is what the source will do, not the agent's reading of the keys. See [decision 0002](docs/decisions/0002-sources-preview-their-own-actions.md).

A **skill** follows the same contract, run by the agent instead of the shell. The output of `list` goes to `lida import`, which validates every item and rejects the whole input, naming the item and the field, if anything is off:

```sh
echo '{"op":"list","source":{"id":"azure-work","query":{"assigned_to":"me"}}}' \
  | ~/bin/azure-tasks | lida import - --source azure-work
```

The import matches tasks by `source` + `external_id`, so running it twice changes nothing. It reports what is new, what changed at the source (field by field), and which open tasks the source no longer lists (only with `--source`, which says the list is complete for that source). The source owns the title, link, priority, its own status (kept as `source_status`) and the Context section; the local status, notes and log are never overwritten.

Only the fields of the schema reach `~/lida`. Keep `description` a short summary with no personal data, and keep each source's credentials in its own file (for example `~/.config/<source>/env`, mode 600), never in `config.yaml`. [`examples/static-adapter.mjs`](examples/static-adapter.mjs) is a minimal adapter that serves tasks from a JSON file, useful to try the flow.

### Agent routines

[`routines/`](routines/) holds the daily routines as plain-text instructions: `bom-dia` (morning plan), `pegar` (pick up a task), `concluir` (finish it), `nova` (new task) and `fim-do-dia` (end of day). They only use the CLI, so any agent with a shell can follow them; the [routines README](routines/README.md) shows how to install them in Claude Code, Codex and others.

## Data layout

```
~/lida/
  config.yaml      # repos, worktree dir, branch pattern, sources, profiles
  tasks/
    LD-0001.md     # one task per file
  days/
    2026-12-17.md  # daily plan and wrap-up (lists in the frontmatter)
  archive/
    2026/          # tasks finished more than 30 days ago
```

An archived task keeps its id, and commands that take an id still find it. Reopening it (`lida status <id> backlog`) moves it back to `tasks/`. See [decision 0003](docs/decisions/0003-archive-is-a-command.md).

Task files can hold client information pulled from the sources, so keep `~/lida` local and don't add a remote.

## Roadmap

1. **Core CLI** (done): `init`, `add`, `list`, `show`, `status`, `note`, `done`, auto-commit.
2. **Git and manual routine** (done): `start` (branch and worktree per repo), `switch`, `link`, `clean`, `day open/close`, `plan`, and the agent routines.
3. **Import and first source** (done): the JSON Schema, `import` with validation and deduplication, `sources`, and the first real source (an Azure DevOps adapter kept outside this repo).
4. **Second source and profiles** (in use): Trello and GitHub Issues adapters, kept outside this repo, and morning plans per profile. Left: checking that a source that is down does not stop the morning plan.
5. **Polish** (in progress): `archive`, `stats` and `list --stale` are done. Left: a full week of real use and, optionally, a single binary and the plan in English.

The detailed plan is in [docs/plano.md](docs/plano.md), in Portuguese for now.

## Development

```sh
npm test            # node:test
npm run typecheck   # tsc --noEmit
```

## License

[MIT](LICENSE)
