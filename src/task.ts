import { parse, stringify } from "yaml";
import { LidaError } from "./util.ts";

export const STATUSES = ["backlog", "today", "doing", "blocked", "done", "dropped"] as const;
export type Status = (typeof STATUSES)[number];
export const OPEN_STATUSES: Status[] = ["backlog", "today", "doing", "blocked"];

export interface TaskMeta {
  id: string;
  title: string;
  source: string;
  external_id: string | null;
  external_url: string | null;
  status: Status;
  priority: number;
  repos: string[];
  branch: string | null;
  parent: string | null;
  created: string;
  updated: string;
  synced_at: string | null;
  [extra: string]: unknown;
}

export interface Task {
  meta: TaskMeta;
  body: string;
}

/** Key order in the frontmatter; unknown keys go last. */
const KEY_ORDER = [
  "id", "title", "source", "external_id", "external_url", "status", "priority",
  "repos", "branch", "parent", "created", "updated", "synced_at",
];

export const ID_RE = /^LD-(\d+)$/;

export function formatId(n: number): string {
  return `LD-${String(n).padStart(4, "0")}`;
}

/** Accepts "LD-0042", "ld-42" or "42". */
export function normalizeId(input: string): string {
  const m = /^(?:ld-)?(\d+)$/i.exec(input.trim());
  if (!m) throw new LidaError(`invalid id: "${input}" (use LD-0042 or 42)`);
  return formatId(Number(m[1]));
}

export function isStatus(s: string): s is Status {
  return (STATUSES as readonly string[]).includes(s);
}

export function parsePriority(input: string | number): number {
  const n = Number(input);
  if (!Number.isInteger(n) || n < 1 || n > 4) throw new LidaError(`invalid priority: "${input}" (use 1 to 4)`);
  return n;
}

export function parseTask(text: string, origin = "task"): Task {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) throw new LidaError(`${origin}: missing frontmatter`);
  let meta: unknown;
  try {
    meta = parse(m[1]);
  } catch (e) {
    throw new LidaError(`${origin}: invalid frontmatter: ${(e as Error).message}`);
  }
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) {
    throw new LidaError(`${origin}: frontmatter must be a map`);
  }
  const t = meta as Record<string, unknown>;
  for (const key of ["id", "title", "status"]) {
    if (typeof t[key] !== "string" || !t[key]) throw new LidaError(`${origin}: missing field "${key}"`);
  }
  if (!isStatus(t.status as string)) throw new LidaError(`${origin}: unknown status "${t.status}"`);
  const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
  const result: TaskMeta = {
    ...t,
    id: t.id as string,
    title: t.title as string,
    source: str(t.source) ?? "manual",
    external_id: str(t.external_id),
    external_url: str(t.external_url),
    status: t.status as Status,
    priority: typeof t.priority === "number" ? t.priority : 3,
    repos: Array.isArray(t.repos) ? t.repos.map(String) : [],
    branch: str(t.branch),
    parent: str(t.parent),
    created: str(t.created) ?? "",
    updated: str(t.updated) ?? "",
    synced_at: str(t.synced_at),
  };
  return { meta: result, body: m[2] };
}

export function serializeTask(task: Task): string {
  const ordered: Record<string, unknown> = {};
  for (const k of KEY_ORDER) ordered[k] = task.meta[k] ?? null;
  for (const [k, v] of Object.entries(task.meta)) if (!(k in ordered)) ordered[k] = v;
  const yaml = stringify(ordered, { flowCollectionPadding: false, lineWidth: 0 })
    // short lists (repos) inline: repos: [a, b]
    .replace(/^repos:\n((?:  - .*\n)+)/m, (_all, items: string) => {
      const list = items.trim().split("\n").map((l) => l.replace(/^\s*- /, "")).join(", ");
      return `repos: [${list}]\n`;
    })
    .replace(/^repos: \[\]$/m, "repos: []");
  return `---\n${yaml}---\n${task.body.replace(/^\r?\n/, "")}`;
}

export function newBody(context = ""): string {
  return `## Context\n${context ? `${context.trim()}\n` : ""}\n## Notes\n\n## Log\n`;
}

/** Appends a line at the end of the "## Log" section (creates it if missing). */
export function appendLog(body: string, line: string): string {
  const entry = `- ${line.replace(/\r?\n/g, " ")}`;
  const lines = body.replace(/\s+$/, "").split("\n");
  const start = lines.findIndex((l) => /^##\s+Log\s*$/.test(l));
  if (start === -1) return `${lines.join("\n")}\n\n## Log\n${entry}\n`;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^##\s/.test(lines[i])) { end = i; break; }
  }
  let insertAt = end;
  while (insertAt > start + 1 && lines[insertAt - 1].trim() === "") insertAt--;
  lines.splice(insertAt, 0, entry);
  return `${lines.join("\n")}\n`;
}

/**
 * The date a done or dropped task was finished, from the log line that recorded it: `updated`
 * also moves with later changes (clean, note, import). Falls back to it for a task closed by hand.
 */
export function finishedOn(task: Task): string | null {
  const { status, updated } = task.meta;
  if (status !== "done" && status !== "dropped") return null;
  const re = status === "done"
    ? /^- (\d{4}-\d{2}-\d{2}) \d{2}:\d{2} completed \(\w+ -> done\)$/gm
    : /^- (\d{4}-\d{2}-\d{2}) \d{2}:\d{2} status: \w+ -> dropped$/gm;
  const last = [...task.body.matchAll(re)].at(-1);
  return last?.[1] ?? /^\d{4}-\d{2}-\d{2}/.exec(updated)?.[0] ?? null;
}
