import { execFileSync } from "node:child_process";
import { LidaError } from "./util.ts";

export function git(cwd: string, args: string[]): string {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch (e) {
    const err = e as { stderr?: string; message: string };
    throw new LidaError(`git ${args.join(" ")} failed: ${(err.stderr || err.message).trim()}`);
  }
}

/** Like git(), but returns null instead of throwing. For probes such as "does this ref exist?". */
export function tryGit(cwd: string, args: string[]): string | null {
  try {
    return git(cwd, args);
  } catch {
    return null;
  }
}

/** Commits only the given paths (relative to home). Does nothing when there is no change. */
export function commit(home: string, paths: string[], message: string): boolean {
  git(home, ["add", "-A", "--", ...paths]);
  const staged = git(home, ["diff", "--cached", "--name-only", "--", ...paths]);
  if (!staged) return false;
  git(home, ["commit", "-q", "-m", message, "--", ...paths]);
  return true;
}
