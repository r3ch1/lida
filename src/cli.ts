#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { type Config, EXAMPLE_CONFIG, loadConfig } from "./config.ts";
import { type Day, addUnique, previousDay, readDay, writeDay } from "./day.ts";
import { commit, git } from "./git.ts";
import { contextOf, formatValue, parseImport, planImport } from "./importer.ts";
import { IMPORT_SCHEMA } from "./schema.ts";
import { Store, writeIfMissing } from "./store.ts";
import {
  ID_RE, OPEN_STATUSES, STATUSES, type Status, type Task,
  appendLog, finishedOn, formatId, isStatus, newBody, normalizeId, parsePriority, serializeTask,
} from "./task.ts";
import { LidaError, addDays, logStamp, nowIso, slugify, today, lidaHome, weekStart } from "./util.ts";
import {
  type WorktreeResult, ensureWorktree, existingWorktrees, lastCommitDate, removeTaskDirIfEmpty, removeWorktree, taskDir,
  worktreeChanges, worktreePath,
} from "./worktree.ts";

const STALE_DAYS = 7;
const ARCHIVE_DAYS = 30;
const STATS_WEEKS = 8;

const HELP = `lida: local personal backlog

Usage: lida <command> [options] [--json]

  init                                   create the data directory, config.yaml and git repo
  add "title" [--repos a,b] [--parent LD-x] [--priority n] [--context "text"]
                                         create a manual task
  list [--status s,s] [--source s] [--repo r] [--all]
                                         list tasks (open ones by default; --all adds finished and archived)
  list --stale [--days n]                finished tasks with worktrees on disk, and tasks in progress
                                         with no activity for n days (default ${STALE_DAYS})
  show <id>                              show a task
  status <id> <status>                   change status (${STATUSES.join(" | ")})
  note <id> "text"                       append a line to the task log
  done <id>                              mark as done and warn about worktrees with uncommitted changes

  plan <id...>                           put tasks in today's plan (status today)
  start <id> [--base ref]                create the branch and a worktree in each repo, status doing
  switch <id>                            show where a task in progress lives and log "resumed"
  link <id> --repos a,b                  add repos to a task (and worktrees, if it was started)
  clean <id> [--force]                   remove the worktrees of a finished task, keeping the branch
  day open                               open today's file and list what was left unfinished
  day close [--summary "text"]           record what was done, what continues and what is blocked

  archive [--days n]                     move tasks finished more than n days ago (default ${ARCHIVE_DAYS}) to archive/<year>/
  stats [--weeks n]                      tasks done per week, for the last n weeks (default ${STATS_WEEKS})

  sources [--profile p]                  list the configured sources (all, or those of a profile)
  import <file.json | -> [--source s]    create or update tasks from a source's output (- reads stdin)
  schema                                 print the JSON Schema of the import format

Data lives in $LIDA_HOME (default ~/lida). Every command that changes state commits there.
`;

interface Ctx {
  store: Store;
  config: Config;
  json: boolean;
}

type Out = { human: string; data: unknown };

function out(ctx: { json: boolean }, result: Out): void {
  if (ctx.json) process.stdout.write(`${JSON.stringify(result.data, null, 2)}\n`);
  else if (result.human) process.stdout.write(`${result.human}\n`);
}

function context(json: boolean): Ctx {
  const home = lidaHome();
  const config = loadConfig(home);
  return { store: new Store(home), config, json };
}

function touch(task: Task, logLine?: string): void {
  task.meta.updated = nowIso();
  if (logLine) task.body = appendLog(task.body, `${logStamp()} ${logLine}`);
}

/** `moved` holds the paths of a file that changed folder, so the commit records both sides. */
function save(ctx: Ctx, task: Task, message: string, moved: string[] = []): void {
  const paths = new Set([ctx.store.write(task), ...moved]);
  commit(ctx.store.home, [...paths].map((p) => ctx.store.rel(p)), `lida: ${message}`);
}

function byPriority(a: Task, b: Task): number {
  return a.meta.priority - b.meta.priority || a.meta.id.localeCompare(b.meta.id);
}

function parseCount(value: unknown, option: string, fallback: number, min: number): number {
  if (value === undefined) return fallback;
  if (!/^\d{1,4}$/.test(value as string) || Number(value) < min) {
    throw new LidaError(`invalid ${option}: "${value}" (use a whole number, ${min} or more)`);
  }
  return Number(value);
}

function oneLine(t: Task): string {
  const repos = t.meta.repos.length ? `  [${t.meta.repos.join(", ")}]` : "";
  return `${t.meta.id}  P${t.meta.priority}  ${t.meta.status.padEnd(7)}  ${t.meta.title}${repos}`;
}

function splitList(v: string | undefined): string[] {
  return (v ?? "").split(",").map((s) => s.trim()).filter(Boolean);
}

function requireArgs(args: string[], n: number, usage: string): void {
  if (args.length < n) throw new LidaError(`usage: lida ${usage}`);
}

function checkRepos(ctx: Ctx, repos: string[]): void {
  const unknown = repos.filter((r) => !(r in ctx.config.repos));
  if (unknown.length) {
    throw new LidaError(`repo(s) not in config.yaml: ${unknown.join(", ")}. Add them under "repos:" first.`);
  }
}

function branchName(ctx: Ctx, id: string, title: string): string {
  return ctx.config.branch_pattern.replaceAll("{id}", id).replaceAll("{slug}", slugify(title));
}

// ---------------------------------------------------------------- commands

function cmdInit(): Out {
  const home = lidaHome();
  for (const dir of ["", "tasks", "days", "archive"]) mkdirSync(join(home, dir), { recursive: true });
  const created: string[] = [];
  for (const dir of ["tasks", "days", "archive"]) {
    if (writeIfMissing(join(home, dir, ".gitkeep"), "")) created.push(`${dir}/.gitkeep`);
  }
  if (writeIfMissing(join(home, "config.yaml"), EXAMPLE_CONFIG)) created.push("config.yaml");
  const isRepo = existsSync(join(home, ".git"));
  if (!isRepo) git(home, ["init", "-q"]);
  const committed = commit(home, ["."], "lida: init");
  return {
    human: isRepo && !created.length
      ? `${home} was already initialized.`
      : `Initialized lida in ${home}. Edit config.yaml to register your repos.`,
    data: { home, created, git_init: !isRepo, committed },
  };
}

function cmdAdd(ctx: Ctx, args: string[], opts: Record<string, unknown>): Out {
  requireArgs(args, 1, 'add "title" [--repos a,b] [--parent LD-x] [--priority n]');
  const title = args.join(" ").trim();
  if (!title) throw new LidaError("title cannot be empty");
  const repos = splitList(opts.repos as string | undefined);
  checkRepos(ctx, repos);
  let parent: string | null = null;
  if (opts.parent) {
    parent = normalizeId(opts.parent as string);
    if (!ctx.store.exists(parent)) throw new LidaError(`parent task ${parent} not found`);
  }
  const priority = opts.priority === undefined ? 3 : parsePriority(opts.priority as string);
  const id = ctx.store.nextId();
  const now = nowIso();
  const task: Task = {
    meta: {
      id, title, source: "manual", external_id: null, external_url: null,
      status: "backlog", priority, repos, branch: branchName(ctx, id, title), parent,
      created: today(), updated: now, synced_at: null,
    },
    body: newBody(opts.context as string | undefined),
  };
  touch(task, parent ? `created from ${parent}` : "created");
  save(ctx, task, `add ${id}`);
  return { human: `Created ${oneLine(task)}`, data: task.meta };
}

function cmdList(ctx: Ctx, opts: Record<string, unknown>): Out {
  const statuses = splitList(opts.status as string | undefined);
  for (const s of statuses) if (!isStatus(s)) throw new LidaError(`unknown status: ${s}`);
  const wanted: Status[] = statuses.length ? (statuses as Status[]) : opts.all || opts.stale ? [...STATUSES] : OPEN_STATUSES;
  const archived = opts.all && !opts.stale ? ctx.store.listArchived() : [];
  const isArchived = new Set(archived);
  const tasks = [...ctx.store.list(), ...archived]
    .filter((t) => wanted.includes(t.meta.status))
    .filter((t) => !opts.source || t.meta.source === opts.source)
    .filter((t) => !opts.repo || t.meta.repos.includes(opts.repo as string))
    .sort(byPriority);
  if (opts.stale) return listStale(ctx, tasks, parseCount(opts.days, "--days", STALE_DAYS, 1));
  return {
    human: tasks.length ? tasks.map((t) => oneLine(t) + (isArchived.has(t) ? "  (archived)" : "")).join("\n") : "No tasks.",
    data: tasks.map((t) => {
      const finished = finishedOn(t);
      return { ...t.meta, ...(finished ? { finished } : {}), ...(isArchived.has(t) ? { archived: true } : {}) };
    }),
  };
}

/**
 * Finished tasks whose worktrees are still on disk, and tasks in progress with no activity for
 * `days` days. A commit in a worktree counts as activity, even if nothing was noted in lida.
 */
function listStale(ctx: Ctx, tasks: Task[], days: number): Out {
  const cutoff = addDays(today(), -days);
  const stale = tasks.flatMap((task) => {
    const { id, repos, status, updated } = task.meta;
    const worktrees = existingWorktrees(ctx.config, repos, id);
    if (status === "done" || status === "dropped") {
      return worktrees.length ? [{ task, reason: "worktrees", worktrees, last_activity: finishedOn(task) }] : [];
    }
    if (status !== "doing") return [];
    const commits = worktrees.map((repo) => lastCommitDate(ctx.config, repo, id) ?? "");
    const last = [updated.slice(0, 10), ...commits].sort().at(-1) as string;
    return last <= cutoff ? [{ task, reason: "inactive", worktrees, last_activity: last || null }] : [];
  });
  const why = (s: (typeof stale)[number]) => (s.reason === "worktrees"
    ? `worktrees still in ${s.worktrees.join(", ")}: lida clean ${s.task.meta.id}`
    : `no activity since ${s.last_activity ?? "(unknown)"}`);
  return {
    human: stale.length ? stale.map((s) => `${oneLine(s.task)}\n    ${why(s)}`).join("\n") : "Nothing stale.",
    data: stale.map(({ task, ...rest }) => ({ ...task.meta, ...rest })),
  };
}

function cmdShow(ctx: Ctx, args: string[]): Out {
  requireArgs(args, 1, "show <id>");
  const task = ctx.store.read(normalizeId(args[0]));
  const worktrees = worktreeStatus(ctx, task);
  return {
    human: serializeTask(task).trimEnd(),
    data: { ...task.meta, task_dir: taskDir(ctx.config, task.meta.id), worktrees, body: task.body },
  };
}

/** Where each worktree of the task is, whether it exists and how many uncommitted changes it has. */
function worktreeStatus(ctx: Ctx, task: Task) {
  return task.meta.repos.map((repo) => {
    const changes = worktreeChanges(ctx.config, repo, task.meta.id);
    return {
      repo, path: worktreePath(ctx.config, repo, task.meta.id),
      exists: changes !== null, uncommitted: changes?.length ?? 0,
    };
  });
}

function cmdStatus(ctx: Ctx, args: string[]): Out {
  requireArgs(args, 2, "status <id> <status>");
  const [rawId, status] = args;
  if (!isStatus(status)) throw new LidaError(`unknown status: ${status} (use ${STATUSES.join(", ")})`);
  if (status === "done") return cmdDone(ctx, [rawId]);
  const task = ctx.store.read(normalizeId(rawId));
  const from = task.meta.status;
  if (from === status) return { human: `${task.meta.id} is already ${status}.`, data: task.meta };
  task.meta.status = status;
  touch(task, `status: ${from} -> ${status}`);
  // An archived task that is reopened goes back to tasks/, where the open ones live.
  const moved = OPEN_STATUSES.includes(status) ? ctx.store.restore(task.meta.id) : [];
  save(ctx, task, `status ${task.meta.id} ${status}`, moved);
  return { human: `${task.meta.id}: ${from} -> ${status}`, data: task.meta };
}

function cmdNote(ctx: Ctx, args: string[]): Out {
  requireArgs(args, 2, 'note <id> "text"');
  const task = ctx.store.read(normalizeId(args[0]));
  const text = args.slice(1).join(" ").trim();
  if (!text) throw new LidaError("note cannot be empty");
  touch(task, text);
  save(ctx, task, `note ${task.meta.id}`);
  return { human: `Note added to ${task.meta.id}.`, data: task.meta };
}

/** The task's worktrees that exist and have uncommitted changes. */
function dirtyWorktrees(ctx: Ctx, task: Task): { repo: string; path: string; changes: string[] }[] {
  const dirty = [];
  for (const repo of task.meta.repos) {
    const changes = worktreeChanges(ctx.config, repo, task.meta.id);
    if (changes?.length) dirty.push({ repo, path: worktreePath(ctx.config, repo, task.meta.id), changes });
  }
  return dirty;
}

function cmdDone(ctx: Ctx, args: string[]): Out {
  requireArgs(args, 1, "done <id>");
  const task = ctx.store.read(normalizeId(args[0]));
  const dirty = dirtyWorktrees(ctx, task);
  const warn = dirty.map((d) => `Warning: ${d.repo} has ${d.changes.length} uncommitted change(s) in ${d.path}`);
  if (task.meta.status === "done") {
    return { human: [`${task.meta.id} is already done.`, ...warn].join("\n"), data: { ...task.meta, dirty } };
  }
  const from = task.meta.status;
  task.meta.status = "done";
  touch(task, `completed (${from} -> done)`);
  save(ctx, task, `done ${task.meta.id}`);
  return { human: [`${task.meta.id} completed.`, ...warn].join("\n"), data: { ...task.meta, dirty } };
}

// ---------------------------------------------------------------- worktrees

/** Creates (or reuses) the task's worktree in each repo. Errors per repo are collected, not thrown. */
function ensureWorktrees(ctx: Ctx, task: Task, repos: string[], base?: string) {
  const branch = task.meta.branch ?? branchName(ctx, task.meta.id, task.meta.title);
  task.meta.branch = branch;
  const worktrees: WorktreeResult[] = [];
  const errors: string[] = [];
  for (const repo of repos) {
    try {
      worktrees.push(ensureWorktree(ctx.config, repo, task.meta.id, branch, base));
    } catch (e) {
      if (!(e instanceof LidaError)) throw e;
      errors.push(e.message);
    }
  }
  return { worktrees, errors };
}

function describeWorktrees(worktrees: WorktreeResult[]): string[] {
  return worktrees.flatMap((w) => [
    `  ${w.repo}: ${w.path} (${w.created ? `new, from ${w.from}` : "existing"})`,
    ...(w.copied.length ? [`    copied: ${w.copied.join(", ")}`] : []),
    ...w.warnings.map((x) => `  warning: ${x}`),
  ]);
}

function cmdStart(ctx: Ctx, args: string[], opts: Record<string, unknown>): Out {
  requireArgs(args, 1, "start <id> [--base ref]");
  const task = ctx.store.read(normalizeId(args[0]));
  const id = task.meta.id;
  if (task.meta.status === "done" || task.meta.status === "dropped") {
    throw new LidaError(`${id} is ${task.meta.status}. Reopen it first: lida status ${id} backlog`);
  }
  if (!task.meta.repos.length) throw new LidaError(`${id} has no repos. Add them with: lida link ${id} --repos a,b`);
  checkRepos(ctx, task.meta.repos);

  const { worktrees, errors } = ensureWorktrees(ctx, task, task.meta.repos, opts.base as string | undefined);
  const dir = taskDir(ctx.config, id);
  const lines = [`${id} ${task.meta.title}`, `branch: ${task.meta.branch}`, `folder: ${dir}`, ...describeWorktrees(worktrees)];
  if (errors.length) {
    // Leave the status alone: what was created stays, and running start again picks up from there.
    const message = [...lines, ...errors.map((e) => `error: ${e}`), `${id} was not started. Fix the above and run lida start ${id} again.`];
    throw new LidaError(message.join("\n"));
  }

  const created = worktrees.filter((w) => w.created).map((w) => w.repo);
  const from = task.meta.status;
  let changed = false;
  if (from !== "doing") {
    task.meta.status = "doing";
    touch(task, `started (${from} -> doing)`);
    changed = true;
  } else if (created.length) {
    touch(task, `worktree created in ${created.join(", ")}`);
    changed = true;
  }
  if (changed) save(ctx, task, `start ${id}`);
  lines.push(changed ? `${id} is in progress.` : `${id} was already in progress, nothing changed.`);
  return { human: lines.join("\n"), data: { ...task.meta, task_dir: dir, worktrees } };
}

function cmdSwitch(ctx: Ctx, args: string[]): Out {
  requireArgs(args, 1, "switch <id>");
  const task = ctx.store.read(normalizeId(args[0]));
  const id = task.meta.id;
  if (task.meta.status !== "doing") {
    throw new LidaError(`${id} is ${task.meta.status}, not in progress. Start it with: lida start ${id}`);
  }
  const worktrees = worktreeStatus(ctx, task);
  const dir = taskDir(ctx.config, id);
  touch(task, "resumed");
  save(ctx, task, `switch ${id}`);
  const context = contextOf(task.body);
  const log = task.body.split("\n").filter((l) => l.startsWith("- ")).slice(-5);
  const human = [
    `${id} ${task.meta.title}`,
    `branch: ${task.meta.branch}`,
    `folder: ${dir}`,
    ...worktrees.map((w) =>
      `  ${w.repo}: ${w.path}${w.exists ? (w.uncommitted ? ` (${w.uncommitted} uncommitted)` : "") : " (missing, run lida start)"}`),
    ...(context ? ["", context] : []),
    "", "Recent log:", ...log,
  ];
  return { human: human.join("\n"), data: { ...task.meta, task_dir: dir, context, worktrees, recent_log: log } };
}

function cmdLink(ctx: Ctx, args: string[], opts: Record<string, unknown>): Out {
  requireArgs(args, 1, "link <id> --repos a,b");
  const repos = splitList(opts.repos as string | undefined);
  if (!repos.length) throw new LidaError("usage: lida link <id> --repos a,b");
  checkRepos(ctx, repos);
  const task = ctx.store.read(normalizeId(args[0]));
  const id = task.meta.id;
  const added = repos.filter((r) => !task.meta.repos.includes(r));
  task.meta.repos = [...task.meta.repos, ...added];
  // A task in progress gets its worktrees right away; otherwise lida start creates them.
  const { worktrees, errors } = task.meta.status === "doing"
    ? ensureWorktrees(ctx, task, added)
    : { worktrees: [] as WorktreeResult[], errors: [] as string[] };
  if (added.length) {
    touch(task, `linked ${added.join(", ")}`);
    save(ctx, task, `link ${id} ${added.join(",")}`);
  }
  const lines = [
    added.length ? `${id} repos: ${task.meta.repos.join(", ")}` : `${id} already had ${repos.join(", ")}.`,
    ...describeWorktrees(worktrees),
    ...errors.map((e) => `error: ${e}`),
  ];
  if (errors.length) throw new LidaError([...lines, `Run lida start ${id} to retry.`].join("\n"));
  return { human: lines.join("\n"), data: { ...task.meta, task_dir: taskDir(ctx.config, id), added, worktrees } };
}

function cmdClean(ctx: Ctx, args: string[], opts: Record<string, unknown>): Out {
  requireArgs(args, 1, "clean <id> [--force]");
  const task = ctx.store.read(normalizeId(args[0]));
  const id = task.meta.id;
  const force = Boolean(opts.force);
  if (task.meta.status !== "done" && task.meta.status !== "dropped" && !force) {
    throw new LidaError(`${id} is ${task.meta.status}. clean is for done or dropped tasks (or use --force).`);
  }
  const dirty = dirtyWorktrees(ctx, task);
  if (dirty.length && !force) {
    const list = dirty.map((d) => `  ${d.repo}: ${d.changes.length} uncommitted change(s) in ${d.path}`);
    throw new LidaError([`${id} has uncommitted changes, nothing was removed:`, ...list, "Commit them, or use --force to discard."].join("\n"));
  }
  const removed = task.meta.repos.filter((repo) => removeWorktree(ctx.config, repo, id, force));
  removeTaskDirIfEmpty(ctx.config, id);
  if (removed.length) {
    touch(task, `worktrees removed: ${removed.join(", ")}`);
    save(ctx, task, `clean ${id}`);
  }
  return {
    human: removed.length
      ? `Removed ${id} worktrees in ${removed.join(", ")}. Branch ${task.meta.branch} was kept.`
      : `${id} has no worktrees.`,
    data: { ...task.meta, removed },
  };
}

// ---------------------------------------------------------------- day and plan

function dayTitle(ctx: Ctx): (id: string) => string {
  return (id) => {
    if (!ctx.store.exists(id)) return id;
    const t = ctx.store.read(id);
    return `${id} ${t.meta.title} (${t.meta.status})`;
  };
}

function saveDay(ctx: Ctx, day: Day, tasks: Task[], message: string): void {
  const paths = tasks.map((t) => ctx.store.rel(ctx.store.write(t)));
  const dayFile = writeDay(ctx.store.home, day, dayTitle(ctx));
  commit(ctx.store.home, [...paths, ctx.store.rel(dayFile)], `lida: ${message}`);
}

/**
 * Today's day file, created if missing. `created` says whether it was just made.
 * Working again after day close reopens the day (unless `reopen` is false, as in day close itself).
 */
function openDay(ctx: Ctx, reopen = true): { day: Day; created: boolean; warnings: string[] } {
  const date = today();
  const existing = readDay(ctx.store.home, date);
  if (existing) {
    if (!existing.closed || !reopen) return { day: existing, created: false, warnings: [] };
    const warning = `${date} had been closed at ${existing.closed.slice(11, 16)}; reopened.`;
    existing.closed = null;
    saveDay(ctx, existing, [], `day reopen ${date}`);
    return { day: existing, created: false, warnings: [warning] };
  }
  const warnings: string[] = [];
  const prev = previousDay(ctx.store.home, date);
  if (prev && !prev.closed) warnings.push(`${prev.date} was not closed (lida day close).`);
  const carried = ctx.store.list()
    .filter((t) => t.meta.status === "today" || t.meta.status === "doing")
    .sort(byPriority)
    .map((t) => t.meta.id);
  const day: Day = {
    date, opened: nowIso(), closed: null, carried_over: carried,
    planned: [], done: [], pending: [], blocked: [], summary: null,
  };
  saveDay(ctx, day, [], `day open ${date}`);
  return { day, created: true, warnings };
}

function metas(ctx: Ctx, ids: string[]) {
  return ids.filter((id) => ctx.store.exists(id)).map((id) => ctx.store.read(id).meta);
}

function cmdDayOpen(ctx: Ctx): Out {
  const { day, created, warnings } = openDay(ctx);
  const doing = ctx.store.list().filter((t) => t.meta.status === "doing");
  const blocked = ctx.store.list().filter((t) => t.meta.status === "blocked");
  const title = dayTitle(ctx);
  const block = (h: string, ids: string[]) => (ids.length ? [`${h}:`, ...ids.map((id) => `  ${title(id)}`)] : []);
  const human = [
    created ? `Opened ${day.date}.` : `${day.date} is already open.`,
    ...warnings.map((w) => `warning: ${w}`),
    ...block("Carried over", day.carried_over),
    ...block("Planned", day.planned),
    ...block("Blocked", blocked.map((t) => t.meta.id)),
  ];
  return {
    human: human.join("\n"),
    data: {
      ...day, created, warnings,
      carried_over_tasks: metas(ctx, day.carried_over),
      planned_tasks: metas(ctx, day.planned),
      doing: doing.map((t) => t.meta),
      blocked_tasks: blocked.map((t) => t.meta),
    },
  };
}

function cmdDayClose(ctx: Ctx, opts: Record<string, unknown>): Out {
  const { day } = openDay(ctx, false);
  const date = day.date;
  const tasks = ctx.store.list();
  const ids = (pred: (t: Task) => boolean) => tasks.filter(pred).map((t) => t.meta.id);
  day.done = ids((t) => t.meta.status === "done" && finishedOn(t) === date);
  day.pending = ids((t) => t.meta.status === "today" || t.meta.status === "doing");
  day.blocked = ids((t) => t.meta.status === "blocked");
  if (typeof opts.summary === "string") day.summary = opts.summary.trim() || null;
  day.closed = nowIso();
  saveDay(ctx, day, [], `day close ${date}`);
  const title = dayTitle(ctx);
  const block = (h: string, list: string[]) => [`${h}:`, ...(list.length ? list.map((id) => `  ${title(id)}`) : ["  (none)"])];
  return {
    human: [`Closed ${date}.`, ...block("Done", day.done), ...block("Continues", day.pending), ...block("Blocked", day.blocked)].join("\n"),
    data: {
      ...day,
      done_tasks: metas(ctx, day.done),
      pending_tasks: metas(ctx, day.pending),
      blocked_tasks: metas(ctx, day.blocked),
    },
  };
}

function cmdDay(ctx: Ctx, args: string[], opts: Record<string, unknown>): Out {
  if (args[0] === "open") return cmdDayOpen(ctx);
  if (args[0] === "close") return cmdDayClose(ctx, opts);
  throw new LidaError('usage: lida day open | lida day close [--summary "text"]');
}

function cmdPlan(ctx: Ctx, args: string[]): Out {
  requireArgs(args, 1, "plan <id...>");
  const ids = [...new Set(args.flatMap((a) => splitList(a)).map(normalizeId))];
  const tasks = ids.map((id) => ctx.store.read(id));
  for (const t of tasks) {
    if (t.meta.status === "done" || t.meta.status === "dropped") {
      throw new LidaError(`${t.meta.id} is ${t.meta.status}. Reopen it first: lida status ${t.meta.id} backlog`);
    }
  }
  const { day } = openDay(ctx);
  const changed: Task[] = [];
  for (const t of tasks) {
    // doing stays doing; backlog and blocked become today
    if (t.meta.status === "backlog" || t.meta.status === "blocked") {
      const from = t.meta.status;
      t.meta.status = "today";
      touch(t, `planned for ${day.date} (${from} -> today)`);
      changed.push(t);
    }
  }
  const before = day.planned.length;
  day.planned = addUnique(day.planned, ids);
  if (changed.length || day.planned.length !== before) saveDay(ctx, day, changed, `plan ${ids.join(" ")}`);
  const title = dayTitle(ctx);
  return {
    human: [`Plan for ${day.date}:`, ...day.planned.map((id) => `  ${title(id)}`)].join("\n"),
    data: { ...day, planned_tasks: metas(ctx, day.planned) },
  };
}

// ---------------------------------------------------------------- archive and stats

function cmdArchive(ctx: Ctx, opts: Record<string, unknown>): Out {
  const cutoff = addDays(today(), -parseCount(opts.days, "--days", ARCHIVE_DAYS, 0));
  const archived: Task[] = [];
  const skipped: { task: Task; worktrees: string[] }[] = [];
  const paths: string[] = [];
  for (const task of ctx.store.list()) {
    const finished = finishedOn(task);
    if (!finished || finished >= cutoff) continue;
    // Its worktrees would be forgotten: they have to be cleaned first.
    const worktrees = existingWorktrees(ctx.config, task.meta.repos, task.meta.id);
    if (worktrees.length) {
      skipped.push({ task, worktrees });
      continue;
    }
    paths.push(...ctx.store.archive(task.meta.id, finished.slice(0, 4)));
    archived.push(task);
  }
  if (archived.length) {
    commit(ctx.store.home, paths.map((p) => ctx.store.rel(p)), `lida: archive ${archived.length} task(s)`);
  }
  return {
    human: [
      archived.length ? `Archived ${archived.length} task(s):` : "Nothing to archive.",
      ...archived.map((t) => `  ${oneLine(t)}`),
      ...skipped.map((s) =>
        `warning: ${s.task.meta.id} was kept, it still has worktrees in ${s.worktrees.join(", ")}: lida clean ${s.task.meta.id}`),
    ].join("\n"),
    data: {
      archived: archived.map((t) => t.meta),
      skipped: skipped.map((s) => ({ ...s.task.meta, worktrees: s.worktrees })),
    },
  };
}

function cmdStats(ctx: Ctx, opts: Record<string, unknown>): Out {
  const count = parseCount(opts.weeks, "--weeks", STATS_WEEKS, 1);
  const current = weekStart(today());
  const done = new Map<string, number>();
  for (let i = count - 1; i >= 0; i--) done.set(addDays(current, -7 * i), 0);
  for (const task of [...ctx.store.list(), ...ctx.store.listArchived()]) {
    const finished = task.meta.status === "done" ? finishedOn(task) : null;
    const week = finished && weekStart(finished);
    if (week && done.has(week)) done.set(week, done.get(week)! + 1);
  }
  const weeks = [...done].map(([week, n]) => ({ week, done: n }));
  const total = weeks.reduce((sum, w) => sum + w.done, 0);
  return {
    human: ["Tasks done per week (week starting on):", ...weeks.map((w) => `  ${w.week}  ${w.done}`), `Total: ${total}`].join("\n"),
    data: { weeks, total },
  };
}

// ---------------------------------------------------------------- sources and import

function cmdSources(ctx: Ctx, opts: Record<string, unknown>): Out {
  const profile = opts.profile as string | undefined;
  let sources = ctx.config.sources;
  if (profile) {
    const ids = ctx.config.profiles[profile];
    if (!ids) {
      const known = Object.keys(ctx.config.profiles);
      throw new LidaError(`unknown profile: ${profile}${known.length ? ` (use ${known.join(", ")})` : ""}`);
    }
    const unknown = ids.filter((id) => id !== "manual" && !sources.some((s) => s.id === id));
    if (unknown.length) throw new LidaError(`profile ${profile} names source(s) not in config.yaml: ${unknown.join(", ")}`);
    sources = ids.filter((id) => id !== "manual").map((id) => sources.find((s) => s.id === id)!);
  }
  const human = sources.length
    ? sources.map((s) => `${s.id}  ${s.skill ? `skill: ${s.skill}` : `adapter: ${s.adapter}`}`).join("\n")
    : "No sources configured.";
  return { human, data: sources.map((s) => ({ ...s, kind: s.skill ? "skill" : "adapter" })) };
}

function cmdImport(ctx: Ctx, args: string[], opts: Record<string, unknown>): Out {
  requireArgs(args, 1, "import <file.json | -> [--source s]");
  const file = args[0];
  let text: string;
  try {
    text = readFileSync(file === "-" ? 0 : file, "utf8");
  } catch (e) {
    throw new LidaError(`import: cannot read ${file === "-" ? "stdin" : file}: ${(e as Error).message}`);
  }
  const items = parseImport(text);
  let next = Number(ID_RE.exec(ctx.store.nextId())![1]);
  const plan = planImport(ctx.store, ctx.config, items, {
    source: opts.source as string | undefined,
    newId: () => formatId(next++),
  });
  const sources = [...new Set([...items.map((i) => i.source), ...(opts.source ? [opts.source as string] : [])])];
  if (plan.writes.length) {
    const paths = plan.writes.map((t) => ctx.store.rel(ctx.store.write(t)));
    commit(ctx.store.home, paths, `lida: import ${sources.join(",")} (${plan.created.length} new, ${plan.changed.length} changed)`);
  }
  const line = (t: Task["meta"]) =>
    `  ${t.id}  P${t.priority}  ${t.status.padEnd(7)}  ${t.title}${t.source_status ? `  (${t.source_status})` : ""}`;
  const human = [
    `Imported ${items.length} item(s) from ${sources.join(", ") || "(none)"}: ` +
      `${plan.created.length} new, ${plan.changed.length} changed, ${plan.unchanged.length} unchanged, ${plan.gone.length} gone.`,
    ...(plan.created.length ? ["New:", ...plan.created.map(line)] : []),
    ...(plan.changed.length ? ["Changed at the source:", ...plan.changed.flatMap((c) => [
      line(c.task),
      ...c.changes.map((x) => `      ${x.field}${x.field === "description" ? " changed" : `: ${formatValue(x.from)} -> ${formatValue(x.to)}`}`),
    ])] : []),
    ...(plan.gone.length ? ["No longer listed at the source (still open here):", ...plan.gone.map(line)] : []),
    ...plan.warnings.map((w) => `warning: ${w}`),
  ];
  return {
    human: human.join("\n"),
    data: {
      sources,
      new: plan.created,
      changed: plan.changed.map((c) => ({ ...c.task, changes: c.changes })),
      unchanged: plan.unchanged,
      gone: plan.gone,
      warnings: plan.warnings,
    },
  };
}

// ---------------------------------------------------------------- main

export function main(argv: string[]): number {
  let json = argv.includes("--json");
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        json: { type: "boolean" },
        help: { type: "boolean", short: "h" },
        all: { type: "boolean" },
        stale: { type: "boolean" },
        days: { type: "string" },
        weeks: { type: "string" },
        repos: { type: "string" },
        repo: { type: "string" },
        parent: { type: "string" },
        priority: { type: "string", short: "p" },
        context: { type: "string" },
        status: { type: "string" },
        source: { type: "string" },
        base: { type: "string" },
        force: { type: "boolean" },
        summary: { type: "string" },
        profile: { type: "string" },
      },
    });
    json = Boolean(values.json);
    const [cmd, ...args] = positionals;
    if (!cmd || values.help || cmd === "help") {
      process.stdout.write(HELP);
      return 0;
    }
    if (cmd === "schema") {
      process.stdout.write(`${JSON.stringify(IMPORT_SCHEMA, null, 2)}\n`);
      return 0;
    }
    if (cmd === "init") {
      out({ json }, cmdInit());
      return 0;
    }
    const ctx = context(json);
    const handlers: Record<string, () => Out> = {
      add: () => cmdAdd(ctx, args, values),
      list: () => cmdList(ctx, values),
      show: () => cmdShow(ctx, args),
      status: () => cmdStatus(ctx, args),
      note: () => cmdNote(ctx, args),
      done: () => cmdDone(ctx, args),
      plan: () => cmdPlan(ctx, args),
      start: () => cmdStart(ctx, args, values),
      switch: () => cmdSwitch(ctx, args),
      link: () => cmdLink(ctx, args, values),
      clean: () => cmdClean(ctx, args, values),
      day: () => cmdDay(ctx, args, values),
      archive: () => cmdArchive(ctx, values),
      stats: () => cmdStats(ctx, values),
      sources: () => cmdSources(ctx, values),
      import: () => cmdImport(ctx, args, values),
    };
    const handler = handlers[cmd];
    if (!handler) throw new LidaError(`unknown command: ${cmd}. See "lida help".`);
    out(ctx, handler());
    return 0;
  } catch (e) {
    const known = e instanceof LidaError || (e as { code?: string }).code?.startsWith("ERR_PARSE_ARGS");
    const message = (e as Error).message;
    if (json) process.stdout.write(`${JSON.stringify({ error: message })}\n`);
    else process.stderr.write(`lida: ${message}\n`);
    if (!known) process.stderr.write(`${(e as Error).stack}\n`);
    return 1;
  }
}

// Lets tests import main() without running the CLI.
function invokedDirectly(): boolean {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === import.meta.filename;
  } catch {
    return false;
  }
}
if (invokedDirectly()) {
  // The reader went away (lida list | head): the change is already committed, so just stop quietly.
  process.stdout.on("error", (e: NodeJS.ErrnoException) => {
    if (e.code !== "EPIPE") throw e;
    process.exit(process.exitCode ?? 0);
  });
  process.exitCode = main(process.argv.slice(2));
}
