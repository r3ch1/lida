# lida

A local-first personal backlog for working with AI coding agents: Claude Code, Codex, Gemini CLI, Cursor, or any agent that can run a shell command. It pulls tasks from sources such as Azure DevOps and Trello, gives each task its own branch and worktree across every repo it touches, and reports status back to the source.

*Lida* is Brazilian Portuguese for the daily work on a farm. "Vou pra lida" means "off to work".

> **Status:** early. Phases 1 and 2 of 5 (core CLI, worktrees, daily routine with manual tasks) are done. See the [roadmap](#roadmap).

## How it works

- **Tasks are markdown files** with YAML frontmatter, one per file, in a local git repo (`~/lida`). You can read and edit them by hand, and every change is a commit, so the git history is the audit trail.
- **The `lida` CLI is the only writer.** It changes task files and runs git, and every command takes `--json` so an agent can read its output.
- **Agent-agnostic by design.** Routines (morning plan, pick up a task, finish a task, end of day) are plain-text instructions that any agent can follow, installed in each agent's own format: skills or slash commands, prompts, `AGENTS.md`. Switching agents changes nothing in your data or the CLI.
- **Bring your own sources.** lida ships no integrations. Each source in the config points to your own skill or executable, kept outside this repo, so it can hold whatever it needs (org names, credentials, client rules). The only contract is the output: tasks in a fixed JSON format, validated by `lida import` against a published JSON Schema (coming in phase 3).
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
| `lida list [--status s,s] [--source s] [--repo r] [--all]` | List tasks (open ones by default), sorted by priority |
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
  archive/         # old finished tasks
```

Task files can hold client information pulled from the sources, so keep `~/lida` local and don't add a remote.

## Roadmap

1. **Core CLI** (done): `init`, `add`, `list`, `show`, `status`, `note`, `done`, auto-commit.
2. **Git and manual routine** (done): `start` (branch and worktree per repo), `switch`, `link`, `clean`, `day open/close`, `plan`, and the agent routines.
3. **Import and first source:** `import` with deduplication, and the Azure DevOps adapter.
4. **Second source and profiles:** the Trello adapter, and morning plans per profile.
5. **Polish:** archiving, simple stats, docs.

The detailed plan is in [docs/plano.md](docs/plano.md), in Portuguese for now.

## Development

```sh
npm test            # node:test
npm run typecheck   # tsc --noEmit
```

## License

[MIT](LICENSE)
