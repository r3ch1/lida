import { cpSync, existsSync, mkdirSync, readdirSync, rmdirSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Config } from "./config.ts";
import { git, tryGit } from "./git.ts";
import { LidaError, today } from "./util.ts";

export interface WorktreeResult {
  repo: string;
  path: string;
  branch: string;
  /** false when the worktree already existed and was reused. */
  created: boolean;
  /** Where the branch came from: an existing local or remote branch, or the base it was cut from. */
  from: string | null;
  copied: string[];
  warnings: string[];
}

/** One folder per task holding a worktree per repo, so an agent opened there sees all of them. */
export function taskDir(config: Config, id: string): string {
  return join(config.worktrees_dir, id);
}

export function worktreePath(config: Config, repo: string, id: string): string {
  return join(taskDir(config, id), repo);
}

/** Removes the task folder once it holds no worktree. Returns whether it is gone. */
export function removeTaskDirIfEmpty(config: Config, id: string): boolean {
  const dir = taskDir(config, id);
  if (!existsSync(dir)) return true;
  if (readdirSync(dir).length) return false;
  rmdirSync(dir);
  return true;
}

function hasRef(repoPath: string, ref: string): boolean {
  return tryGit(repoPath, ["show-ref", "--verify", "--quiet", ref]) !== null;
}

/** origin's default branch (origin/main), or HEAD when there is no remote. */
function defaultBase(repoPath: string): string {
  const head = tryGit(repoPath, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]);
  if (head) return head;
  for (const name of ["main", "master"]) {
    if (hasRef(repoPath, `refs/remotes/origin/${name}`)) return `origin/${name}`;
  }
  return "HEAD";
}

/**
 * Makes sure the task's worktree exists in one repo, with the task's branch checked out.
 * Reuses the worktree if it is there, and the branch if it exists locally or on origin.
 */
export function ensureWorktree(
  config: Config, repo: string, id: string, branch: string, base?: string,
): WorktreeResult {
  const rc = config.repos[repo];
  if (!rc) throw new LidaError(`repo "${repo}" is not in config.yaml`);
  if (!existsSync(rc.path)) throw new LidaError(`${repo}: ${rc.path} does not exist`);
  if (tryGit(rc.path, ["rev-parse", "--git-dir"]) === null) throw new LidaError(`${repo}: ${rc.path} is not a git repo`);

  const path = worktreePath(config, repo, id);
  const result: WorktreeResult = { repo, path, branch, created: false, from: null, copied: [], warnings: [] };

  if (existsSync(path)) {
    const current = tryGit(path, ["rev-parse", "--abbrev-ref", "HEAD"]);
    if (current === null) throw new LidaError(`${repo}: ${path} exists but is not a git worktree`);
    if (current !== branch) result.warnings.push(`${repo}: worktree is on "${current}", not "${branch}"`);
    return result;
  }

  const hasOrigin = tryGit(rc.path, ["remote", "get-url", "origin"]) !== null;
  if (hasOrigin && tryGit(rc.path, ["fetch", "-q", "origin"]) === null) {
    result.warnings.push(`${repo}: git fetch failed, using what is already local`);
  }

  if (hasRef(rc.path, `refs/heads/${branch}`)) {
    git(rc.path, ["worktree", "add", "-q", path, branch]);
    result.from = branch;
  } else if (hasOrigin && hasRef(rc.path, `refs/remotes/origin/${branch}`)) {
    git(rc.path, ["worktree", "add", "-q", "--track", "-b", branch, path, `origin/${branch}`]);
    result.from = `origin/${branch}`;
  } else {
    const from = base ?? defaultBase(rc.path);
    git(rc.path, ["worktree", "add", "-q", "--no-track", "-b", branch, path, from]);
    result.from = from;
  }
  result.created = true;

  for (const rel of rc.copy) {
    const src = join(rc.path, rel);
    const dest = join(path, rel);
    if (!existsSync(src)) continue;
    if (existsSync(dest)) continue;
    mkdirSync(dirname(dest), { recursive: true });
    cpSync(src, dest, { recursive: true });
    result.copied.push(rel);
  }
  return result;
}

/** The repos where the task's worktree is still on disk. */
export function existingWorktrees(config: Config, repos: string[], id: string): string[] {
  return repos.filter((repo) => existsSync(worktreePath(config, repo, id)));
}

/** Date of the last commit in the task's worktree in one repo, in local time; null when there is none. */
export function lastCommitDate(config: Config, repo: string, id: string): string | null {
  const path = worktreePath(config, repo, id);
  if (!existsSync(path)) return null;
  const seconds = tryGit(path, ["log", "-1", "--format=%ct"]);
  return seconds ? today(new Date(Number(seconds) * 1000)) : null;
}

/** Uncommitted changes in the task's worktree in one repo; null when there is no worktree. */
export function worktreeChanges(config: Config, repo: string, id: string): string[] | null {
  const path = worktreePath(config, repo, id);
  if (!existsSync(path)) return null;
  return git(path, ["status", "--porcelain"]).split("\n").filter(Boolean);
}

/** Removes the task's worktree in one repo, keeping the branch. Returns false when there was none. */
export function removeWorktree(config: Config, repo: string, id: string, force: boolean): boolean {
  const rc = config.repos[repo];
  const path = worktreePath(config, repo, id);
  if (!existsSync(path)) return false;
  if (!rc) throw new LidaError(`repo "${repo}" is not in config.yaml, remove ${path} by hand`);
  git(rc.path, ["worktree", "remove", ...(force ? ["--force"] : []), path]);
  return true;
}
