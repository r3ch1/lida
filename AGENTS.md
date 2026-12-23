# lida: notes for agents

- Read [README.md](README.md) for what lida is and [docs/plano.md](docs/plano.md) (in Portuguese) for the plan and the early decisions.
- Before changing a routine, the CLI or the source contract, check [docs/decisions/](docs/decisions/README.md) for the reason behind the current behavior. If the change alters that behavior, add a decision in the same commit.
- `routines/` is symlinked into the agents' command folders, so an edit there takes effect at once, before any commit.
- Code, CLI and docs are in English. Never put client names, ticket numbers or internal links in this repo.
- Check with `npm test` and `npm run typecheck`.
