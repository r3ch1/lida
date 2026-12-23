import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, test } from "node:test";
import { addDays, today, weekStart } from "../src/util.ts";

const CLI = join(import.meta.dirname, "..", "src", "cli.ts");
const ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t",
  GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
};
let root: string;
let home: string;

function lida(args: string[], input?: string) {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", input, env: { ...ENV, LIDA_HOME: home } });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
function json(...args: string[]) {
  const r = lida([...args, "--json"]);
  const data = JSON.parse(r.out);
  if (r.code !== 0) throw new Error(data.error);
  return data;
}
function git(cwd: string, args: string[], env = {}): string {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", env: { ...ENV, ...env } });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}
const ids = (list: { id: string }[]) => list.map((t) => t.id);
const daysAgo = (n: number) => addDays(today(), -n);
const taskFile = (id: string) => join(home, "tasks", `${id}.md`);
const archiveFile = (id: string, date: string) => join(home, "archive", date.slice(0, 4), `${id}.md`);

/** Rewrites today's date in the task file, log and `updated` included, as if it all happened on `date`. */
function backdate(id: string, date: string) {
  const text = readFileSync(taskFile(id), "utf8").replaceAll(today(), date);
  writeFileSync(taskFile(id), text);
  git(home, ["commit", "-q", "-am", "backdate"]);
}
const isClean = () => assert.equal(git(home, ["status", "--porcelain"]), "");

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "lida-p5-"));
  home = join(root, "lida");
  const api = join(root, "api");
  mkdirSync(api);
  git(api, ["init", "-q", "-b", "main"]);
  const old = `${daysAgo(60)}T12:00:00`;
  git(api, ["commit", "-q", "--allow-empty", "-m", "init"], { GIT_AUTHOR_DATE: old, GIT_COMMITTER_DATE: old });
  assert.equal(lida(["init"]).code, 0);
  writeFileSync(join(home, "config.yaml"), [
    "repos:", `  api: ${api}`, `worktrees_dir: ${join(root, "wt")}`,
    "sources:", "  - id: src", "    adapter: /bin/true", "",
  ].join("\n"));
  git(home, ["commit", "-q", "-am", "config"]);
});

test("weekStart is the Monday, across months and years", () => {
  assert.equal(weekStart("2026-12-21"), "2026-12-21");
  assert.equal(weekStart("2026-12-27"), "2026-12-21");
  assert.equal(weekStart("2027-01-01"), "2026-12-28");
});

test("archive moves only tasks finished more than 30 days ago, and commits", () => {
  for (const t of ["old done", "old dropped", "recent", "old but open", "exactly 30"]) json("add", t);
  json("done", "1");
  json("status", "2", "dropped");
  json("done", "3");
  json("done", "5");
  for (const id of ["LD-0001", "LD-0002", "LD-0004"]) backdate(id, daysAgo(31));
  backdate("LD-0005", daysAgo(30));

  assert.deepEqual(ids(json("archive").archived), ["LD-0001", "LD-0002"]);
  assert.ok(existsSync(archiveFile("LD-0001", daysAgo(31))));
  assert.ok(!existsSync(taskFile("LD-0001")));
  isClean();
  const commits = git(home, ["rev-list", "--count", "HEAD"]);
  assert.deepEqual(json("archive").archived, []);
  assert.equal(git(home, ["rev-list", "--count", "HEAD"]), commits);
  assert.equal(json("add", "next").id, "LD-0006");
});

test("the finish date comes from the log, not from later changes", () => {
  json("add", "Done long ago");
  json("done", "1");
  backdate("LD-0001", daysAgo(40));
  json("note", "1", "a late note");
  assert.deepEqual(ids(json("archive").archived), ["LD-0001"]);
});

test("archived tasks: found by id, listed with --all, back in tasks/ when reopened", () => {
  json("add", "Old");
  json("done", "1");
  backdate("LD-0001", daysAgo(40));
  json("archive");
  assert.equal(json("show", "1").title, "Old");
  assert.deepEqual(json("list", "--status", "done"), []);
  assert.equal(json("list", "--all")[0].archived, true);
  json("note", "1", "still archived");
  assert.ok(existsSync(archiveFile("LD-0001", daysAgo(40))));
  isClean();

  json("status", "1", "backlog");
  assert.ok(existsSync(taskFile("LD-0001")));
  assert.ok(!existsSync(archiveFile("LD-0001", daysAgo(40))));
  assert.deepEqual(ids(json("list")), ["LD-0001"]);
  isClean();
});

test("importing an item whose task is archived does not create it again", () => {
  const item = { source: "src", external_id: "9", title: "From source", status: "Closed" };
  const run = (it: object) => JSON.parse(lida(["import", "-", "--source", "src", "--json"], JSON.stringify([it])).out);
  assert.equal(run(item).new.length, 1);
  json("done", "1");
  backdate("LD-0001", daysAgo(40));
  json("archive");
  const same = run(item);
  assert.deepEqual([same.new.length, same.unchanged.length], [0, 1]);
  const reopened = run({ ...item, status: "Active" });
  assert.deepEqual([reopened.new.length, reopened.changed.length], [0, 1]);
  assert.ok(existsSync(archiveFile("LD-0001", daysAgo(40))));
  isClean();
});

test("a finished task with worktrees is stale and is not archived until cleaned", () => {
  json("add", "With worktree", "--repos", "api");
  json("start", "1");
  assert.deepEqual(json("list", "--stale"), []);
  json("done", "1");
  backdate("LD-0001", daysAgo(40));
  const [stale] = json("list", "--stale");
  assert.deepEqual([stale.id, stale.reason, stale.worktrees], ["LD-0001", "worktrees", ["api"]]);
  const r = json("archive");
  assert.deepEqual([ids(r.archived), ids(r.skipped)], [[], ["LD-0001"]]);
  json("clean", "1");
  assert.deepEqual(json("list", "--stale"), []);
  assert.deepEqual(ids(json("archive").archived), ["LD-0001"]);
});

test("a task in progress is stale after 7 days without activity, commits included", () => {
  const dir = json("start", json("add", "Quiet", "--repos", "api").id).task_dir;
  backdate("LD-0001", daysAgo(8));
  const [stale] = json("list", "--stale");
  assert.deepEqual([stale.reason, stale.last_activity], ["inactive", daysAgo(8)]);
  assert.deepEqual(json("list", "--stale", "--days", "9"), []);
  git(join(dir, "api"), ["commit", "-q", "--allow-empty", "-m", "work"]);
  assert.deepEqual(json("list", "--stale"), []);
});

test("stats counts done tasks per week, archived ones included", () => {
  for (const t of ["this week", "last week", "archived", "dropped"]) json("add", t);
  for (const id of ["1", "2", "3"]) json("done", id);
  json("status", "4", "dropped");
  backdate("LD-0002", daysAgo(7));
  backdate("LD-0003", daysAgo(35));
  json("archive");
  const { weeks, total } = json("stats");
  assert.equal(weeks.length, 8);
  assert.deepEqual(weeks.map((w: { done: number }) => w.done), [0, 0, 1, 0, 0, 0, 1, 1]);
  assert.equal(weeks.at(-1).week, weekStart(today()));
  assert.equal(total, 3);
  assert.equal(json("stats", "--weeks", "1").total, 1);
});

test("bad --days and --weeks are rejected", () => {
  for (const args of [["archive", "--days", "x"], ["list", "--stale", "--days", "0"], ["stats", "--weeks", "1.5"]]) {
    const r = lida(args);
    assert.equal(r.code, 1);
    assert.match(r.err, /invalid --(days|weeks)/);
  }
});

test("done today means finished today, not changed today", () => {
  json("add", "Done yesterday");
  json("add", "Done today");
  json("done", "1");
  backdate("LD-0001", daysAgo(1));
  json("done", "2");
  json("note", "1", "a note today");
  assert.deepEqual(json("day", "close").done, ["LD-0002"]);
  const finished = json("list", "--status", "done").map((t: { finished: string }) => t.finished);
  assert.deepEqual(finished, [daysAgo(1), today()]);
});
