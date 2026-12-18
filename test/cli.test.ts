import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, test } from "node:test";

const CLI = join(import.meta.dirname, "..", "src", "cli.ts");
let home: string;

function lida(...args: string[]) {
  const r = spawnSync(process.execPath, [CLI, ...args], {
    encoding: "utf8",
    env: {
      ...process.env, LIDA_HOME: home,
      GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t",
    },
  });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
const json = (...args: string[]) => JSON.parse(lida(...args, "--json").out);
const gitLog = () =>
  spawnSync("git", ["-C", home, "log", "--format=%s"], { encoding: "utf8" }).stdout.trim().split("\n");

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "lida-test-"));
  assert.equal(lida("init").code, 0);
  writeFileSync(join(home, "config.yaml"), "repos:\n  api: ~/code/api\n  front: ~/code/front\n");
});

test("init is idempotent", () => {
  const r = json("init");
  assert.equal(r.git_init, false);
  assert.deepEqual(r.created, []);
});

test("add creates tasks/LD-0001.md with valid frontmatter and commits", () => {
  const t = json("add", "First task", "--repos", "api,front", "--priority", "2");
  assert.equal(t.id, "LD-0001");
  assert.deepEqual(t.repos, ["api", "front"]);
  assert.equal(t.status, "backlog");
  assert.ok(existsSync(join(home, "tasks", "LD-0001.md")));
  assert.equal(gitLog()[0], "lida: add LD-0001");
  assert.equal(json("add", "Second").id, "LD-0002");
});

test("list --json returns a parseable, filtered and sorted array", () => {
  json("add", "low", "-p", "4");
  json("add", "high", "-p", "1", "--repos", "api");
  json("add", "finished");
  json("done", "3");
  const open = json("list");
  assert.ok(Array.isArray(open));
  assert.deepEqual(open.map((t: { title: string }) => t.title), ["high", "low"]);
  assert.equal(json("list", "--all").length, 3);
  assert.equal(json("list", "--repo", "api").length, 1);
  assert.deepEqual(json("list", "--status", "done").map((t: { id: string }) => t.id), ["LD-0003"]);
  assert.deepEqual(json("list", "--source", "trello"), []);
});

test("status, note and done update the file, the log and git", () => {
  json("add", "task");
  assert.equal(json("status", "1", "blocked").status, "blocked");
  json("note", "LD-0001", "waiting", "for reply");
  assert.equal(json("done", "ld-1").status, "done");
  const file = readFileSync(join(home, "tasks", "LD-0001.md"), "utf8");
  assert.match(file, /^status: done$/m);
  assert.match(file, /- .* status: backlog -> blocked\n- .* waiting for reply\n- .* completed \(blocked -> done\)\n$/);
  assert.deepEqual(gitLog().slice(0, 3), ["lida: done LD-0001", "lida: note LD-0001", "lida: status LD-0001 blocked"]);
  assert.match(json("show", "1").body, /waiting for reply/);
});

test("errors exit with code 1 and a JSON message", () => {
  const cases = [
    ["add", "x", "--repos", "unknown"],
    ["add", "x", "--parent", "99"],
    ["add", "x", "-p", "9"],
    ["show", "7"],
    ["status", "1", "maybe"],
    ["comando-que-nao-existe"],
  ];
  for (const args of cases) {
    const r = lida(...args, "--json");
    assert.equal(r.code, 1, args.join(" "));
    assert.ok(JSON.parse(r.out).error, args.join(" "));
  }
});

test("commands before init tell you to run lida init", () => {
  home = mkdtempSync(join(tmpdir(), "lida-vazio-"));
  const r = lida("list");
  assert.equal(r.code, 1);
  assert.match(r.err, /lida init/);
});

test("each source needs exactly one of skill or adapter", () => {
  const write = (sources: string) =>
    writeFileSync(join(home, "config.yaml"), `repos: {}\nsources:\n${sources}`);
  write("  - { id: azure, skill: my-azure-skill }\n  - { id: trello, adapter: ~/bin/trello-tasks }\n");
  assert.equal(lida("list").code, 0);
  write("  - { id: azure }\n");
  assert.match(lida("list").err, /exactly one of "skill" or "adapter"/);
  write("  - { id: azure, skill: a, adapter: b }\n");
  assert.match(lida("list").err, /exactly one of "skill" or "adapter"/);
});

test("a reader that closes the pipe early does not crash the CLI", () => {
  for (let i = 0; i < 5; i++) json("add", `task ${i}`, "--context", "x".repeat(2000));
  const r = spawnSync("sh", ["-c", `"${process.execPath}" "${CLI}" list --all --json | true`], {
    encoding: "utf8", env: { ...process.env, LIDA_HOME: home },
  });
  assert.doesNotMatch(r.stderr, /EPIPE|Error/);
  assert.equal(r.status, 0);
});
