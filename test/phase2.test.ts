import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, test } from "node:test";

const CLI = join(import.meta.dirname, "..", "src", "cli.ts");
const ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t",
  GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
};
let root: string;
let home: string;
let wt: string;

function lida(...args: string[]) {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", env: { ...ENV, LIDA_HOME: home } });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
function json(...args: string[]) {
  const r = lida(...args, "--json");
  const data = JSON.parse(r.out);
  if (r.code !== 0) throw new Error(`lida ${args.join(" ")} failed: ${data.error}`);
  return data;
}
function git(cwd: string, ...args: string[]): string {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", env: ENV });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}
const lidaLog = () => git(home, "log", "--format=%s").split("\n");

/** A bare "origin" with one commit on main, and a clone of it as the main checkout. */
function makeRepo(name: string): string {
  const origin = join(root, "origins", `${name}.git`);
  mkdirSync(origin, { recursive: true });
  git(origin, "init", "-q", "--bare", "-b", "main");
  const checkout = join(root, "code", name);
  git(root, "clone", "-q", origin, checkout);
  writeFileSync(join(checkout, "README.md"), `# ${name}\n`);
  writeFileSync(join(checkout, ".gitignore"), ".env\n");
  git(checkout, "add", ".");
  git(checkout, "commit", "-q", "-m", "init");
  git(checkout, "push", "-q", "origin", "HEAD:main");
  git(checkout, "remote", "set-head", "origin", "main");
  return checkout;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "lida-p2-"));
  home = join(root, "lida");
  wt = join(root, "worktrees");
  const api = makeRepo("api");
  makeRepo("front");
  makeRepo("docs");
  writeFileSync(join(api, ".env"), "SECRET=1\n");
  assert.equal(lida("init").code, 0);
  writeFileSync(join(home, "config.yaml"), [
    "repos:",
    `  api: { path: ${api}, copy: [.env, missing.txt] }`,
    `  front: ${join(root, "code", "front")}`,
    `  docs: ${join(root, "code", "docs")}`,
    `worktrees_dir: ${wt}`,
    "",
  ].join("\n"));
  git(home, "commit", "-q", "-am", "test config");
});

test("start on a task with 2 repos creates 2 worktrees on the same branch", () => {
  json("add", "Fix rounding", "--repos", "api,front");
  const t = json("start", "1");
  assert.equal(t.status, "doing");
  assert.equal(t.branch, "feat/LD-0001-fix-rounding");
  assert.equal(t.worktrees.length, 2);
  // one folder per task, holding a worktree per repo
  assert.equal(t.task_dir, join(wt, "LD-0001"));
  assert.deepEqual(readdirSync(t.task_dir).sort(), ["api", "front"]);
  const shown = json("show", "1");
  assert.equal(shown.task_dir, t.task_dir);
  assert.deepEqual(shown.worktrees.map((w: { exists: boolean }) => w.exists), [true, true]);
  for (const repo of ["api", "front"]) {
    const path = join(wt, "LD-0001", repo);
    assert.equal(git(path, "rev-parse", "--abbrev-ref", "HEAD"), "feat/LD-0001-fix-rounding");
  }
  // branch cut from origin/main, without tracking it
  assert.equal(t.worktrees[0].from, "origin/main");
  assert.equal(spawnSync("git", ["-C", join(wt, "LD-0001", "api"), "rev-parse", "@{u}"]).status, 128);
  // ignored files listed in copy go into the new worktree; missing ones are skipped
  assert.deepEqual(t.worktrees[0].copied, [".env"]);
  assert.equal(readFileSync(join(wt, "LD-0001", "api", ".env"), "utf8"), "SECRET=1\n");
  // the main checkouts are untouched
  assert.equal(git(join(root, "code", "api"), "rev-parse", "--abbrev-ref", "HEAD"), "main");
  assert.equal(lidaLog()[0], "lida: start LD-0001");
});

test("running start twice changes nothing", () => {
  json("add", "Twice", "--repos", "api,front");
  json("start", "1");
  const commits = lidaLog().length;
  const again = json("start", "1");
  assert.equal(again.status, "doing");
  assert.ok(again.worktrees.every((w: { created: boolean }) => !w.created));
  assert.equal(lidaLog().length, commits);
  assert.equal((readFileSync(join(home, "tasks", "LD-0001.md"), "utf8").match(/started/g) ?? []).length, 1);
});

test("start reuses a branch that already exists on origin", () => {
  json("add", "Remote branch", "--repos", "front");
  const front = join(root, "code", "front");
  git(front, "checkout", "-q", "-b", "feat/LD-0001-remote-branch");
  writeFileSync(join(front, "wip.txt"), "wip\n");
  git(front, "add", ".");
  git(front, "commit", "-q", "-m", "wip");
  git(front, "push", "-q", "origin", "feat/LD-0001-remote-branch");
  git(front, "checkout", "-q", "main");
  git(front, "branch", "-q", "-D", "feat/LD-0001-remote-branch");
  const t = json("start", "1");
  assert.equal(t.worktrees[0].from, "origin/feat/LD-0001-remote-branch");
  assert.ok(existsSync(join(wt, "LD-0001", "front", "wip.txt")));
});

test("start fails clearly without repos, with a broken repo, or on a done task", () => {
  json("add", "No repos");
  assert.match(lida("start", "1").err, /no repos.*lida link/s);
  writeFileSync(join(home, "config.yaml"),
    readFileSync(join(home, "config.yaml"), "utf8").replace(/docs: .*/, `docs: ${join(root, "nope")}`));
  json("add", "Broken", "--repos", "api,docs");
  const r = lida("start", "2");
  assert.equal(r.code, 1);
  assert.match(r.err, /docs: .*does not exist/);
  assert.equal(json("show", "2").status, "backlog");
  json("done", "1");
  assert.match(lida("start", "1").err, /is done/);
});

test("two tasks in progress at once, with switch between them", () => {
  json("add", "One", "--repos", "api");
  json("add", "Two", "--repos", "api,front", "--context", "Details from the ticket");
  json("start", "1");
  json("start", "2");
  assert.deepEqual(json("list", "--status", "doing").map((t: { id: string }) => t.id), ["LD-0001", "LD-0002"]);
  writeFileSync(join(wt, "LD-0002", "api", "new.txt"), "x\n");
  const s = json("switch", "2");
  assert.equal(s.context, "Details from the ticket");
  assert.deepEqual(s.worktrees.map((w: { repo: string; uncommitted: number }) => [w.repo, w.uncommitted]), [["api", 1], ["front", 0]]);
  json("switch", "1");
  assert.match(readFileSync(join(home, "tasks", "LD-0002.md"), "utf8"), /- .* resumed\n$/);
  assert.deepEqual(lidaLog().slice(0, 2), ["lida: switch LD-0001", "lida: switch LD-0002"]);
  json("add", "Not started");
  assert.match(lida("switch", "3").err, /not in progress/);
});

test("link adds repos, and creates worktrees right away when the task is in progress", () => {
  json("add", "Grow", "--repos", "api");
  assert.deepEqual(json("link", "1", "--repos", "front").repos, ["api", "front"]);
  assert.ok(!existsSync(join(wt, "LD-0001", "front")));
  json("start", "1");
  assert.ok(existsSync(join(wt, "LD-0001", "front")));
  const l = json("link", "1", "--repos", "docs,api");
  assert.deepEqual(l.added, ["docs"]);
  assert.equal(git(join(wt, "LD-0001", "docs"), "rev-parse", "--abbrev-ref", "HEAD"), l.branch);
  assert.equal(lida("link", "1", "--repos", "unknown").code, 1);
});

test("clean removes worktrees of a finished task and keeps the branch", () => {
  json("add", "Finish", "--repos", "api,front");
  json("start", "1");
  assert.match(lida("clean", "1").err, /is doing/);
  writeFileSync(join(wt, "LD-0001", "api", "dirty.txt"), "x\n");
  const done = json("done", "1");
  assert.equal(done.dirty[0].repo, "api");
  assert.match(lida("clean", "1").err, /uncommitted changes, nothing was removed/);
  assert.ok(existsSync(join(wt, "LD-0001", "front")));
  const c = json("clean", "1", "--force");
  assert.deepEqual(c.removed, ["api", "front"]);
  assert.ok(!existsSync(join(wt, "LD-0001", "api")));
  assert.ok(!existsSync(join(wt, "LD-0001")), "empty task folder is removed");
  assert.ok(git(join(root, "code", "api"), "branch", "--list", c.branch).includes(c.branch));
  assert.equal(json("clean", "1").removed.length, 0);
});

test("a full manual day: day open, plan, start, done, day close, next day carries over", () => {
  const opened = json("day", "open");
  assert.equal(opened.created, true);
  assert.equal(json("day", "open").created, false);
  json("add", "Alpha", "--repos", "api");
  json("add", "Beta", "--repos", "front");
  json("add", "Gamma");
  const plan = json("plan", "1", "2,3");
  assert.deepEqual(plan.planned, ["LD-0001", "LD-0002", "LD-0003"]);
  assert.deepEqual(plan.planned_tasks.map((t: { status: string }) => t.status), ["today", "today", "today"]);
  json("start", "1");
  json("start", "2");
  json("done", "1");
  json("status", "3", "blocked");
  const closed = json("day", "close", "--summary", "Alpha shipped.\nBeta halfway.");
  assert.deepEqual(closed.done, ["LD-0001"]);
  assert.deepEqual(closed.pending, ["LD-0002"]);
  assert.deepEqual(closed.blocked, ["LD-0003"]);
  const file = readFileSync(join(home, "days", `${opened.date}.md`), "utf8");
  assert.match(file, /^planned: \[LD-0001, LD-0002, LD-0003\]$/m);
  assert.match(file, /## Done\n- LD-0001 Alpha \(done\)\n/);
  assert.match(file, /## Summary\nAlpha shipped.\nBeta halfway.\n$/);
  assert.equal(lidaLog()[0], `lida: day close ${opened.date}`);
  assert.equal(git(home, "status", "--porcelain"), "");

  // Next day: move today's file into the past and open again.
  const past = "2000-01-01";
  writeFileSync(join(home, "days", `${past}.md`), file.replace(`date: ${opened.date}`, `date: ${past}`));
  spawnSync("rm", [join(home, "days", `${opened.date}.md`)]);
  const next = json("day", "open");
  assert.deepEqual(next.carried_over, ["LD-0002"]);
  assert.deepEqual(next.warnings, []);
  assert.deepEqual(next.blocked_tasks.map((t: { id: string }) => t.id), ["LD-0003"]);
});

test("plan rejects finished tasks; day needs open or close", () => {
  json("add", "x");
  json("done", "1");
  assert.match(lida("plan", "1").err, /is done/);
  assert.match(lida("day").err, /usage: lida day open/);
});

test("repo config accepts { path, copy } and rejects copy paths outside the repo", () => {
  writeFileSync(join(home, "config.yaml"), "repos:\n  api: { path: /x, copy: [../secret] }\n");
  assert.match(lida("list").err, /inside the repo/);
  writeFileSync(join(home, "config.yaml"), "repos:\n  api: { copy: [.env] }\n");
  assert.match(lida("list").err, /must be a path or \{ path, copy \}/);
});

test("working after day close reopens the day; closing again does not reopen it", () => {
  json("day", "open");
  json("day", "close");
  json("add", "Late task");
  const p = json("plan", "1");
  assert.equal(p.closed, null);
  assert.deepEqual(lidaLog().slice(0, 2), [`lida: plan LD-0001`, `lida: day reopen ${p.date}`]);
  const again = json("day", "open");
  assert.deepEqual(again.warnings, []);
  json("day", "close");
  json("day", "close");
  assert.ok(!lidaLog().slice(0, 2).some((m: string) => m.startsWith("lida: day reopen")));
  json("day", "close");
  const reopened = json("day", "open");
  assert.match(reopened.warnings[0], /had been closed at \d\d:\d\d; reopened/);
});
