import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { LidaError, expandHome } from "./util.ts";

/**
 * A task source. lida ships no integrations: each source points to the user's own
 * skill (run by the agent) or executable (JSON in, JSON out), kept outside this repo.
 * Exactly one of `skill` or `adapter` must be set.
 */
export interface SourceConfig {
  id: string;
  skill?: string;
  adapter?: string;
  query?: Record<string, unknown>;
  on_start?: Record<string, unknown>;
  on_done?: Record<string, unknown>;
}

export interface Config {
  repos: Record<string, string>;
  worktrees_dir: string;
  branch_pattern: string;
  profiles: Record<string, string[]>;
  sources: SourceConfig[];
}

export const DEFAULT_CONFIG: Config = {
  repos: {},
  worktrees_dir: "~/code/.worktrees",
  branch_pattern: "feat/{id}-{slug}",
  profiles: {},
  sources: [],
};

export const EXAMPLE_CONFIG = `# Repos tasks can use: name -> path of the main checkout
repos:
  # my-repo: ~/code/my-repo

# Where worktrees go: {worktrees_dir}/{repo}/{id}
worktrees_dir: ~/code/.worktrees

# Branch name for each task
branch_pattern: "feat/{id}-{slug}"

# Groups of sources used by the morning routine (/bom-dia <profile>)
profiles:
  personal: [manual]

# External sources. Each points to your own skill or executable, which must
# return tasks in the lida import format (see "lida schema", coming in phase 3)
sources: []
#  - id: azure-work
#    skill: my-azure-skill        # a skill your agent runs, or:
#    # adapter: ~/bin/azure-tasks  # an executable (JSON in, JSON out)
#    query: { assigned_to: me, states: [New, In Progress, On Hold] }
#    on_start: { status: In Progress }
#    on_done:  { status: Ready For Testing, comment: true }
`;

export function loadConfig(home: string): Config {
  const file = join(home, "config.yaml");
  if (!existsSync(file)) {
    throw new LidaError(`config.yaml not found in ${home}. Run "lida init".`);
  }
  let raw: unknown;
  try {
    raw = parse(readFileSync(file, "utf8")) ?? {};
  } catch (e) {
    throw new LidaError(`invalid config.yaml: ${(e as Error).message}`);
  }
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new LidaError("invalid config.yaml: top level must be a map");
  }
  const r = raw as Partial<Config>;
  const repos: Record<string, string> = {};
  for (const [name, path] of Object.entries(r.repos ?? {})) {
    if (typeof path !== "string") throw new LidaError(`config.yaml: path of repo "${name}" must be a string`);
    repos[name] = expandHome(path);
  }
  const sources = r.sources ?? [];
  if (!Array.isArray(sources)) throw new LidaError("config.yaml: sources must be a list");
  for (const s of sources) {
    if (!s || typeof s.id !== "string") throw new LidaError("config.yaml: every source needs an id");
    const kinds = [s.skill, s.adapter].filter((v) => typeof v === "string" && v.trim());
    if (kinds.length !== 1) {
      throw new LidaError(`config.yaml: source "${s.id}" needs exactly one of "skill" or "adapter"`);
    }
  }
  return {
    repos,
    worktrees_dir: expandHome(r.worktrees_dir ?? DEFAULT_CONFIG.worktrees_dir),
    branch_pattern: r.branch_pattern ?? DEFAULT_CONFIG.branch_pattern,
    profiles: r.profiles ?? {},
    sources,
  };
}
