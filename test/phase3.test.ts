import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, test } from "node:test";
import { replaceContext } from "../src/importer.ts";
import { IMPORT_SCHEMA, validate } from "../src/schema.ts";

const CLI = join(import.meta.dirname, "..", "src", "cli.ts");
const ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t",
  GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
};
let home: string;

function lida(args: string[], input?: string) {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", input, env: { ...ENV, LIDA_HOME: home } });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
function json(args: string[], input?: string) {
  const r = lida([...args, "--json"], input);
  const data = JSON.parse(r.out);
  if (r.code !== 0) throw new Error(`lida ${args.join(" ")} failed: ${data.error}`);
  return data;
}
const importJson = (items: unknown, ...extra: string[]) => json(["import", "-", ...extra], JSON.stringify(items));
const commits = () => spawnSync("git", ["log", "--format=%s"], { cwd: home, encoding: "utf8" }).stdout.trim().split("\n");

const ITEMS = [
  { source: "azure", external_id: "1234", title: "Fix rounding", url: "https://example.com/1234", status: "New", priority: 2, description: "Rounding is off by one cent.", repos_hint: ["api"] },
  { source: "azure", external_id: "1235", title: "Slow report", status: "New" },
];

beforeEach(() => {
  home = join(mkdtempSync(join(tmpdir(), "lida-p3-")), "lida");
  assert.equal(lida(["init"]).code, 0);
  writeFileSync(join(home, "config.yaml"), [
    "repos:", "  api: /tmp/does-not-matter/api", "  web: /tmp/does-not-matter/web",
    "profiles:", "  work: [azure, manual]", "  side: [trello]",
    "sources:",
    "  - id: azure", "    adapter: ~/bin/azure-tasks", "    query: { assigned_to: me }",
    "    on_start: { status: In Progress }", "    on_done: { status: Resolved, comment: true }",
    "  - id: trello", "    skill: my-trello", "    language: pt-BR",
    "",
  ].join("\n"));
});

// ---------------------------------------------------------------- schema

test("the validator accepts the example of the contract", () => {
  assert.deepEqual(validate(IMPORT_SCHEMA, ITEMS), []);
});

test("the validator points to each item and field", () => {
  const errors = validate(IMPORT_SCHEMA, [
    { source: "azure", external_id: "1", title: "ok" },
    { source: "azure", external_id: "", title: "x", priority: 5, owner: "someone@example.com", url: "ftp://x" },
  ]);
  const got = errors.map((e) => `${e.path.join(".")}: ${e.message}`).sort();
  assert.deepEqual(got, [
    "1.external_id: must not be empty",
    "1.owner: is not part of the contract",
    "1.priority: must be at most 4",
    "1.url: must match ^https?://",
  ]);
  assert.deepEqual(validate(IMPORT_SCHEMA, { tasks: [] }).map((e) => e.message), ["must be array, got object"]);
});

test("lida schema prints the published schema", () => {
  const r = lida(["schema"]);
  assert.equal(r.code, 0);
  const printed = JSON.parse(r.out);
  const file = JSON.parse(readFileSync(join(import.meta.dirname, "..", "schema", "import.schema.json"), "utf8"));
  assert.deepEqual(printed, file);
});

// ---------------------------------------------------------------- import

test("an input outside the schema is rejected with the item and the field, and nothing changes", () => {
  const before = commits();
  const r = lida(["import", "-"], JSON.stringify([
    ITEMS[0],
    { source: "azure", external_id: "9", title: "Bad", priority: "high", reporter_email: "a@b.c" },
  ]));
  assert.equal(r.code, 1);
  assert.match(r.err, /nothing was changed/);
  assert.match(r.err, /item 2 \(external_id "9"\), field "priority": must be integer, got string/);
  assert.match(r.err, /item 2 \(external_id "9"\), field "reporter_email": is not part of the contract/);
  assert.deepEqual(json(["list"]), []);
  assert.deepEqual(commits(), before);

  const bad = lida(["import", "-", "--json"], "not json");
  assert.equal(bad.code, 1);
  assert.match(JSON.parse(bad.out).error, /not valid JSON/);
});

test("sources not in config.yaml and duplicated items are rejected", () => {
  const unknown = lida(["import", "-"], JSON.stringify([{ source: "jira", external_id: "1", title: "x" }]));
  assert.equal(unknown.code, 1);
  assert.match(unknown.err, /source "jira" is not in config.yaml/);
  const dup = lida(["import", "-"], JSON.stringify([ITEMS[1], ITEMS[1]]));
  assert.match(dup.err, /item 2 .*same source and external_id as item 1/);
  const other = lida(["import", "-", "--source", "trello"], JSON.stringify([ITEMS[1]]));
  assert.match(other.err, /differs from --source trello/);
  assert.deepEqual(json(["list"]), []);
});

test("importing creates tasks with the source fields", () => {
  const r = importJson(ITEMS);
  assert.equal(r.new.length, 2);
  const [a, b] = r.new;
  assert.equal(a.id, "LD-0001");
  assert.equal(a.source, "azure");
  assert.equal(a.external_id, "1234");
  assert.equal(a.external_url, "https://example.com/1234");
  assert.equal(a.source_status, "New");
  assert.equal(a.priority, 2);
  assert.equal(a.status, "backlog");
  assert.deepEqual(a.repos, ["api"]);
  assert.ok(a.synced_at);
  assert.equal(b.id, "LD-0002");
  assert.equal(b.priority, 3);
  const shown = json(["show", "LD-0001"]);
  assert.match(shown.body, /## Context\nRounding is off by one cent\.\n/);
  assert.match(shown.body, /imported from azure \(New\)/);
  assert.deepEqual(commits()[0], "lida: import azure (2 new, 0 changed)");
});

test("importing the same list twice does not duplicate tasks nor commit", () => {
  importJson(ITEMS);
  const before = commits();
  const r = importJson(ITEMS);
  assert.equal(r.new.length, 0);
  assert.equal(r.changed.length, 0);
  assert.equal(r.unchanged.length, 2);
  assert.equal(json(["list"]).length, 2);
  assert.deepEqual(commits(), before);
});

test("an item changed at the source is reported as changed, field by field", () => {
  importJson(ITEMS);
  json(["note", "LD-0001", "my own note"]);
  json(["status", "LD-0001", "today"]);
  const updated = { ...ITEMS[0], title: "Fix rounding on statements", status: "Active", priority: 1, description: "New summary.", repos_hint: ["api", "web"] };
  const r = importJson([updated, ITEMS[1]]);
  assert.equal(r.changed.length, 1);
  const c = r.changed[0];
  assert.equal(c.id, "LD-0001");
  const fields = Object.fromEntries(c.changes.map((x: { field: string; from: unknown; to: unknown }) => [x.field, [x.from, x.to]]));
  assert.deepEqual(fields, {
    title: ["Fix rounding", "Fix rounding on statements"],
    source_status: ["New", "Active"],
    priority: [2, 1],
    description: ["Rounding is off by one cent.", "New summary."],
    repos: [["api"], ["api", "web"]],
  });
  const task = json(["show", "LD-0001"]);
  // the source owns title, priority, status at the source and context; the local status and the log stay
  assert.equal(task.title, "Fix rounding on statements");
  assert.equal(task.status, "today");
  assert.match(task.body, /## Context\nNew summary\.\n\n## Notes/);
  assert.match(task.body, /my own note/);
  assert.match(task.body, /changed at azure: title: Fix rounding -> Fix rounding on statements; source_status: New -> Active/);
  assert.equal(commits()[0], "lida: import azure (0 new, 1 changed)");

  const human = lida(["import", "-"], JSON.stringify([{ ...updated, status: "Resolved" }, ITEMS[1]]));
  assert.match(human.out, /Changed at the source:\n  LD-0001 .*\n      source_status: Active -> Resolved\n(?!      )/);
});

test("open tasks the source no longer lists are reported as gone, and left alone", () => {
  importJson(ITEMS);
  json(["status", "LD-0001", "done"]);
  const r = importJson([], "--source", "azure");
  assert.deepEqual(r.gone.map((t: { id: string }) => t.id), ["LD-0002"]);
  assert.equal(json(["show", "LD-0002"]).status, "backlog");
  // without --source an empty list says nothing about any source
  assert.deepEqual(importJson([]).gone, []);
});

test("a manual task is never matched by an import", () => {
  json(["add", "Fix rounding"]);
  importJson(ITEMS);
  assert.equal(json(["list"]).length, 3);
});

test("blocked_reason starts the task as blocked and changes are reported", () => {
  const r = importJson([{ ...ITEMS[1], blocked_reason: "waiting for PO approval" }]);
  assert.equal(r.new[0].status, "blocked");
  assert.equal(r.new[0].blocked_reason, "waiting for PO approval");
  assert.match(json(["show", "LD-0001"]).body, /blocked: waiting for PO approval/);
  const again = importJson([{ ...ITEMS[1], blocked_reason: null }]);
  assert.deepEqual(again.changed[0].changes, [{ field: "blocked_reason", from: "waiting for PO approval", to: null }]);
  assert.equal(json(["show", "LD-0001"]).blocked_reason, undefined);
});

test("repos_hint not in config.yaml are ignored with a warning", () => {
  const r = importJson([{ ...ITEMS[1], repos_hint: ["api", "mobile"] }]);
  assert.deepEqual(r.new[0].repos, ["api"]);
  assert.match(r.warnings[0], /mobile/);
});

// ---------------------------------------------------------------- sources

test("lida sources lists all sources or those of a profile", () => {
  const all = json(["sources"]);
  assert.deepEqual(all.map((s: { id: string; kind: string }) => [s.id, s.kind]), [["azure", "adapter"], ["trello", "skill"]]);
  assert.deepEqual(all[0].on_done, { status: "Resolved", comment: true });
  assert.ok(!all[0].adapter.startsWith("~"), "adapter path is expanded");
  assert.equal(all[1].language, "pt-BR");
  assert.deepEqual(json(["sources", "--profile", "work"]).map((s: { id: string }) => s.id), ["azure"]);
  const bad = lida(["sources", "--profile", "nope"]);
  assert.match(bad.err, /unknown profile: nope \(use work, side\)/);
  const cfg = join(home, "config.yaml");
  writeFileSync(cfg, readFileSync(cfg, "utf8").replace("language: pt-BR", "language: portuguese"));
  assert.match(lida(["sources"]).err, /"language" of source "trello" must be a language code/);
});

// ---------------------------------------------------------------- body helpers

test("replaceContext keeps the other sections", () => {
  const body = "## Context\nold\n\n## Notes\nmine\n\n## Log\n- x\n";
  assert.equal(replaceContext(body, "new"), "## Context\nnew\n\n## Notes\nmine\n\n## Log\n- x\n");
  assert.equal(replaceContext(body, ""), "## Context\n\n## Notes\nmine\n\n## Log\n- x\n");
  assert.equal(replaceContext("## Log\n- x\n", "c"), "## Context\nc\n\n## Log\n- x\n");
});

// ---------------------------------------------------------------- adapter protocol

test("the example adapter's list output goes through lida import, and start and done answer ok", () => {
  const adapter = join(import.meta.dirname, "..", "examples", "static-adapter.mjs");
  const file = join(home, "..", "sample.json");
  writeFileSync(file, JSON.stringify([{ external_id: "7", title: "From a file", priority: 1 }]));
  const source = { id: "azure", query: { file }, on_start: { status: "In Progress" } };
  const run = (req: object) => spawnSync(process.execPath, [adapter], { encoding: "utf8", input: JSON.stringify(req) });

  const listed = run({ op: "list", source });
  assert.equal(listed.status, 0, listed.stderr);
  const r = importJson(JSON.parse(listed.stdout), "--source", "azure");
  assert.equal(r.new[0].title, "From a file");
  assert.equal(r.new[0].external_id, "7");

  for (const op of ["start", "done", "comment"]) {
    const res = run({ op, source, external_id: "7", comment: "done" });
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(JSON.parse(res.stdout), { ok: true });
  }
  assert.equal(run({ op: "start", source }).status, 1);
});

test("the example adapter previews with dry_run and rejects keys it does not know", () => {
  const adapter = join(import.meta.dirname, "..", "examples", "static-adapter.mjs");
  const run = (req: object) => spawnSync(process.execPath, [adapter], { encoding: "utf8", input: JSON.stringify(req) });
  const source = { id: "azure", on_done: { status: "Done", comment: true } };

  const preview = run({ op: "done", source, external_id: "7", comment: "all good", dry_run: true });
  assert.equal(preview.status, 0, preview.stderr);
  assert.deepEqual(JSON.parse(preview.stdout), {
    ok: true, dry_run: true, actions: ['comment on 7', 'set the status of 7 to "Done"'],
  });
  assert.equal(preview.stderr, "", "a dry run does nothing");

  const typo = run({ op: "done", source: { id: "azure", on_done: { statuss: "Done" } }, external_id: "7", dry_run: true });
  assert.equal(typo.status, 1);
  assert.match(typo.stderr, /on_done\.statuss is not a key of this source/);
});

test("headings in a description stay inside the Context section, so a re-import finds no change", () => {
  const description = "Bug · Air\n\n## Steps\n1. open\n# Expected\nworks";
  importJson([{ ...ITEMS[1], description }]);
  const body = json(["show", "LD-0001"]).body;
  assert.match(body, /^## Context\nBug · Air\n\n\\## Steps\n1\. open\n\\# Expected\nworks\n\n## Notes/);
  const again = importJson([{ ...ITEMS[1], description }]);
  assert.equal(again.unchanged.length, 1);
});
