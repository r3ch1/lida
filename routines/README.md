# Routines

Plain-text instructions an agent follows to run the day with lida. They only use the `lida` CLI (with `--json`) and the sources in `config.yaml`, so they work with any agent that can run a shell command.

| Routine | What it does |
| --- | --- |
| `bom-dia [profile]` | Open the day, import from the sources, show what is open and choose today's tasks |
| `pegar <id>` | Start a task: branch and worktree in each repo |
| `concluir <id>` | Check the worktrees, draft the report and mark the task done |
| `nova "title"` | Create a manual task, optionally derived from another |
| `fim-do-dia` | Review the day, decide what continues and close it |

The names are Portuguese on purpose (*bom dia* is "good morning", *pegar* is "pick up", *concluir* is "finish", *nova* is "new", *fim do dia* is "end of day"). The instructions are in English and tell the agent to talk in the user's language.

## Install

Each file is markdown with a small frontmatter (`description`, `argument-hint`) and `$ARGUMENTS` where the arguments go. Claude Code and Codex read this format as is. Symlink them so updates to the repo reach the agent:

```sh
# Claude Code: slash commands /bom-dia, /pegar ...
mkdir -p ~/.claude/commands
ln -sf "$PWD"/routines/{bom-dia,pegar,concluir,nova,fim-do-dia}.md ~/.claude/commands/

# Codex CLI: custom prompts /prompts:bom-dia ...
mkdir -p ~/.codex/prompts
ln -sf "$PWD"/routines/{bom-dia,pegar,concluir,nova,fim-do-dia}.md ~/.codex/prompts/
```

Other agents:

- **Gemini CLI** reads TOML commands from `~/.gemini/commands/`. Write a `bom-dia.toml` with `description = "..."` and `prompt = """..."""` holding the body of the markdown file, with `$ARGUMENTS` changed to `{{args}}`.
- **Agents without custom commands** (or with an `AGENTS.md`): add a line such as "When I say *bom dia*, follow routines/bom-dia.md from the lida repo", pointing to the absolute path.
