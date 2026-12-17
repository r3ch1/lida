#!/usr/bin/env node
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { type Config, EXAMPLE_CONFIG, loadConfig } from "./config.ts";
import { commit, git } from "./git.ts";
import { Store, writeIfMissing } from "./store.ts";
import {
  OPEN_STATUSES, STATUSES, type Status, type Task,
  appendLog, isStatus, newBody, normalizeId, parsePriority, serializeTask,
} from "./task.ts";
import { LidaError, logStamp, nowIso, slugify, today, lidaHome } from "./util.ts";

const HELP = `lida: local personal backlog

Usage: lida <command> [options] [--json]

  init                                   create the data directory, config.yaml and git repo
  add "title" [--repos a,b] [--parent LD-x] [--priority n] [--context "text"]
                                         create a manual task
  list [--status s,s] [--source s] [--repo r] [--all]
                                         list tasks (open ones by default)
  show <id>                              show a task
  status <id> <status>                   change status (${STATUSES.join(" | ")})
  note <id> "text"                       append a line to the task log
  done <id>                              mark as done and warn about worktrees with uncommitted changes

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

function save(ctx: Ctx, task: Task, message: string): void {
  const path = ctx.store.write(task);
  commit(ctx.store.home, [ctx.store.rel(path)], `lida: ${message}`);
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
  const wanted: Status[] = statuses.length ? (statuses as Status[]) : opts.all ? [...STATUSES] : OPEN_STATUSES;
  const tasks = ctx.store.list()
    .filter((t) => wanted.includes(t.meta.status))
    .filter((t) => !opts.source || t.meta.source === opts.source)
    .filter((t) => !opts.repo || t.meta.repos.includes(opts.repo as string))
    .sort((a, b) => a.meta.priority - b.meta.priority || a.meta.id.localeCompare(b.meta.id));
  return {
    human: tasks.length ? tasks.map(oneLine).join("\n") : "No tasks.",
    data: tasks.map((t) => t.meta),
  };
}

function cmdShow(ctx: Ctx, args: string[]): Out {
  requireArgs(args, 1, "show <id>");
  const task = ctx.store.read(normalizeId(args[0]));
  return { human: serializeTask(task).trimEnd(), data: { ...task.meta, body: task.body } };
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
  save(ctx, task, `status ${task.meta.id} ${status}`);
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
    const path = join(ctx.config.worktrees_dir, repo, task.meta.id);
    if (!existsSync(path)) continue;
    const changes = git(path, ["status", "--porcelain"]).split("\n").filter(Boolean);
    if (changes.length) dirty.push({ repo, path, changes });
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
        repos: { type: "string" },
        repo: { type: "string" },
        parent: { type: "string" },
        priority: { type: "string", short: "p" },
        context: { type: "string" },
        status: { type: "string" },
        source: { type: "string" },
      },
    });
    json = Boolean(values.json);
    const [cmd, ...args] = positionals;
    if (!cmd || values.help || cmd === "help") {
      process.stdout.write(HELP);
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
if (invokedDirectly()) process.exitCode = main(process.argv.slice(2));
