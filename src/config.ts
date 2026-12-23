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
  /** Language of what is written at the source (comments, titles), such as en or pt-BR. Read by the routines. */
  language?: string;
}

/** A repo tasks can use. In config.yaml it is either a path or { path, copy }. */
export interface RepoConfig {
  /** Main checkout, never touched by lida. */
  path: string;
  /** Ignored files or folders (relative to the repo) copied into each new worktree, like .env. */
  copy: string[];
}

export interface Config {
  repos: Record<string, RepoConfig>;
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
  # with ignored files copied into each new worktree:
  # my-api: { path: ~/code/my-api, copy: [.env, .claude/settings.local.json] }

# Where worktrees go: one folder per task, {worktrees_dir}/{id}/{repo}
worktrees_dir: ~/code/.worktrees

# Branch name for each task
branch_pattern: "feat/{id}-{slug}"

# Groups of sources used by the morning routine (/bom-dia <profile>)
profiles:
  personal: [manual]

# External sources. Each points to your own skill or executable, which must
# return tasks in the lida import format (see "lida schema")
sources: []
#  - id: azure-work
#    skill: my-azure-skill        # a skill your agent runs, or:
#    # adapter: ~/bin/azure-tasks  # an executable (JSON in, JSON out)
#    query: { assigned_to: me, states: [New, In Progress, On Hold] }
#    on_start: { status: In Progress }
#    on_done:  { status: Ready For Testing, comment: true }
#    language: en                 # what lida writes at the source (comments) is in this language
`;

function parseRepo(name: string, value: unknown): RepoConfig {
  if (typeof value === "string") return { path: expandHome(value), copy: [] };
  const v = value as { path?: unknown; copy?: unknown } | null;
  if (!v || typeof v !== "object" || typeof v.path !== "string") {
    throw new LidaError(`config.yaml: repo "${name}" must be a path or { path, copy }`);
  }
  const copy = v.copy ?? [];
  if (!Array.isArray(copy) || copy.some((c) => typeof c !== "string" || !c.trim())) {
    throw new LidaError(`config.yaml: "copy" of repo "${name}" must be a list of paths`);
  }
  for (const c of copy as string[]) {
    if (c.startsWith("/") || c.split(/[\\/]/).includes("..")) {
      throw new LidaError(`config.yaml: "copy" of repo "${name}" must hold paths inside the repo: ${c}`);
    }
  }
  return { path: expandHome(v.path), copy: copy as string[] };
}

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
  const repos: Record<string, RepoConfig> = {};
  for (const [name, value] of Object.entries((r.repos ?? {}) as Record<string, unknown>)) {
    repos[name] = parseRepo(name, value);
  }
  const sources = r.sources ?? [];
  if (!Array.isArray(sources)) throw new LidaError("config.yaml: sources must be a list");
  for (const s of sources) {
    if (!s || typeof s.id !== "string") throw new LidaError("config.yaml: every source needs an id");
    const kinds = [s.skill, s.adapter].filter((v) => typeof v === "string" && v.trim());
    if (kinds.length !== 1) {
      throw new LidaError(`config.yaml: source "${s.id}" needs exactly one of "skill" or "adapter"`);
    }
    if (s.language !== undefined && (typeof s.language !== "string" || !/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(s.language))) {
      throw new LidaError(`config.yaml: "language" of source "${s.id}" must be a language code such as en or pt-BR`);
    }
  }
  return {
    repos,
    worktrees_dir: expandHome(r.worktrees_dir ?? DEFAULT_CONFIG.worktrees_dir),
    branch_pattern: r.branch_pattern ?? DEFAULT_CONFIG.branch_pattern,
    profiles: r.profiles ?? {},
    // adapters are run by the agent's shell, which may quote the path: expand ~ here
    sources: sources.map((s) => (s.adapter ? { ...s, adapter: expandHome(s.adapter) } : s)),
  };
}
