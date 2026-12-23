import type { Config } from "./config.ts";
import { IMPORT_SCHEMA, type SchemaError, validate } from "./schema.ts";
import type { Store } from "./store.ts";
import { OPEN_STATUSES, type Task, type TaskMeta, appendLog, newBody } from "./task.ts";
import { LidaError, logStamp, nowIso, today } from "./util.ts";

/** One task as a source returns it (schema/import.schema.json). */
export interface ImportItem {
  source: string;
  external_id: string;
  title: string;
  url?: string | null;
  status?: string | null;
  priority?: number;
  description?: string | null;
  repos_hint?: string[];
  blocked_reason?: string | null;
}

export interface FieldChange {
  field: string;
  from: unknown;
  to: unknown;
}

export interface ImportPlan {
  /** Tasks to write, new and changed. */
  writes: Task[];
  created: TaskMeta[];
  changed: { task: TaskMeta; changes: FieldChange[] }[];
  unchanged: TaskMeta[];
  /** Open local tasks of the imported sources that the source no longer lists. */
  gone: TaskMeta[];
  warnings: string[];
}

function describe(items: unknown, path: (string | number)[]): string {
  if (!path.length) return "input";
  const [index, ...rest] = path;
  const item = Array.isArray(items) ? (items[index as number] as Record<string, unknown> | undefined) : undefined;
  const ext = item && typeof item === "object" && typeof item.external_id === "string" ? ` (external_id "${item.external_id}")` : "";
  const where = `item ${(index as number) + 1}${ext}`;
  return rest.length ? `${where}, field "${rest.join(".")}"` : where;
}

/** Parses and validates the input against the contract. Throws with every problem found, one per line. */
export function parseImport(text: string): ImportItem[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new LidaError(`import: input is not valid JSON: ${(e as Error).message}`);
  }
  const errors: SchemaError[] = validate(IMPORT_SCHEMA, data);
  if (errors.length) {
    const lines = errors.slice(0, 20).map((e) => `  ${describe(data, e.path)}: ${e.message}`);
    if (errors.length > 20) lines.push(`  ... and ${errors.length - 20} more`);
    throw new LidaError(
      [`import rejected, nothing was changed. The input does not match the contract (lida schema):`, ...lines].join("\n"),
    );
  }
  return data as ImportItem[];
}

/** "## Context" text of a task, trimmed. */
export function contextOf(body: string): string {
  const m = /^##\s+Context\s*\n([\s\S]*?)(?=^##\s|(?![\s\S]))/m.exec(body);
  return m ? m[1].trim() : "";
}

/** Replaces the "## Context" section (creates it at the top if missing). */
export function replaceContext(body: string, text: string): string {
  const content = text.trim() ? `${text.trim()}\n\n` : "\n";
  const re = /^(##\s+Context\s*\n)[\s\S]*?(?=^##\s|(?![\s\S]))/m;
  if (re.test(body)) return body.replace(re, (_all, heading: string) => `${heading}${content}`);
  return `## Context\n${content}${body}`;
}

const norm = (v: string | null | undefined) => (v ?? "").trim();

/**
 * A source's description as it goes into the Context section. Lines that look like markdown
 * headings are escaped (\#), or they would end the section and split the task file.
 */
export function contextText(description: string | null | undefined): string {
  return norm(description).replace(/\r\n?/g, "\n").replace(/^([ \t]{0,3})(#)/gm, "$1\\$2");
}

/**
 * Works out what an import changes, without writing anything. The source is the authority for
 * title, link, priority, status at the source and context; the local status, notes and log are
 * never touched, so a divergence is reported for the routine to ask about.
 */
export function planImport(
  store: Store, config: Config, items: ImportItem[], opts: { source?: string; newId: () => string },
): ImportPlan {
  const known = new Set(config.sources.map((s) => s.id));
  const problems: string[] = [];
  const seen = new Map<string, number>();
  items.forEach((item, i) => {
    const where = `item ${i + 1} (external_id "${item.external_id}")`;
    if (!known.has(item.source)) problems.push(`  ${where}: source "${item.source}" is not in config.yaml`);
    if (opts.source && item.source !== opts.source) {
      problems.push(`  ${where}: source "${item.source}" differs from --source ${opts.source}`);
    }
    const key = `${item.source}\u0000${item.external_id}`;
    if (seen.has(key)) problems.push(`  ${where}: same source and external_id as item ${(seen.get(key) as number) + 1}`);
    else seen.set(key, i);
  });
  if (opts.source && !known.has(opts.source)) problems.unshift(`  --source ${opts.source} is not in config.yaml`);
  if (problems.length) throw new LidaError(["import rejected, nothing was changed:", ...problems].join("\n"));

  const tasks = store.list();
  const byKey = new Map<string, Task>();
  // Archived tasks count too, or an item the source still lists would come back as a new task.
  for (const t of [...store.listArchived(), ...tasks]) {
    if (t.meta.external_id !== null) byKey.set(`${t.meta.source}\u0000${t.meta.external_id}`, t);
  }

  const plan: ImportPlan = { writes: [], created: [], changed: [], unchanged: [], gone: [], warnings: [] };
  const now = nowIso();
  const stamp = logStamp();

  for (const item of items) {
    const hints = item.repos_hint ?? [];
    const repos = hints.filter((r) => r in config.repos);
    const unknownRepos = hints.filter((r) => !(r in config.repos));
    if (unknownRepos.length) {
      plan.warnings.push(`${item.source} ${item.external_id}: repos_hint not in config.yaml, ignored: ${unknownRepos.join(", ")}`);
    }
    const existing = byKey.get(`${item.source}\u0000${item.external_id}`);

    if (!existing) {
      const id = opts.newId();
      const blocked = norm(item.blocked_reason);
      const task: Task = {
        meta: {
          id, title: item.title.trim(), source: item.source, external_id: item.external_id,
          external_url: item.url ?? null, status: blocked ? "blocked" : "backlog",
          priority: item.priority ?? 3, repos, branch: null, parent: null,
          created: today(), updated: now, synced_at: now,
          source_status: item.status ?? null,
          ...(blocked ? { blocked_reason: blocked } : {}),
        },
        body: newBody(contextText(item.description)),
      };
      const at = item.status ? ` (${item.status})` : "";
      task.body = appendLog(task.body, `${stamp} imported from ${item.source}${at}`);
      if (blocked) task.body = appendLog(task.body, `${stamp} blocked: ${blocked}`);
      plan.writes.push(task);
      plan.created.push(task.meta);
      continue;
    }

    const m = existing.meta;
    const changes: FieldChange[] = [];
    const set = (field: string, from: unknown, to: unknown, apply: () => void) => {
      if (from === to) return;
      changes.push({ field, from, to });
      apply();
    };
    set("title", m.title, item.title.trim(), () => { m.title = item.title.trim(); });
    if (item.url !== undefined) set("url", m.external_url, item.url, () => { m.external_url = item.url ?? null; });
    if (item.status !== undefined) {
      set("source_status", m.source_status ?? null, item.status, () => { m.source_status = item.status; });
    }
    if (item.priority !== undefined) set("priority", m.priority, item.priority, () => { m.priority = item.priority as number; });
    if (item.description !== undefined) {
      const before = contextOf(existing.body);
      const after = contextText(item.description);
      set("description", before, after, () => { existing.body = replaceContext(existing.body, after); });
    }
    if (item.blocked_reason !== undefined) {
      const before = norm(m.blocked_reason as string | null | undefined) || null;
      const after = norm(item.blocked_reason) || null;
      set("blocked_reason", before, after, () => {
        if (after) m.blocked_reason = after;
        else delete m.blocked_reason;
      });
    }
    const added = repos.filter((r) => !m.repos.includes(r));
    if (added.length) {
      changes.push({ field: "repos", from: [...m.repos], to: [...m.repos, ...added] });
      m.repos = [...m.repos, ...added];
    }

    if (!changes.length) {
      plan.unchanged.push(m);
      continue;
    }
    m.updated = now;
    m.synced_at = now;
    const summary = changes.map((c) => (
      c.field === "description" ? "description" : `${c.field}: ${formatValue(c.from)} -> ${formatValue(c.to)}`
    ));
    existing.body = appendLog(existing.body, `${stamp} changed at ${item.source}: ${summary.join("; ")}`);
    plan.writes.push(existing);
    plan.changed.push({ task: m, changes });
  }

  const sources = new Set([...items.map((i) => i.source), ...(opts.source ? [opts.source] : [])]);
  const listed = new Set(items.map((i) => `${i.source}\u0000${i.external_id}`));
  plan.gone = tasks
    .filter((t) => sources.has(t.meta.source) && t.meta.external_id !== null)
    .filter((t) => OPEN_STATUSES.includes(t.meta.status))
    .filter((t) => !listed.has(`${t.meta.source}\u0000${t.meta.external_id}`))
    .map((t) => t.meta);
  return plan;
}

/** A field value for messages: (none) for empty, [a, b] for lists. */
export function formatValue(v: unknown): string {
  if (v === null || v === undefined || v === "") return "(none)";
  if (Array.isArray(v)) return `[${v.join(", ")}]`;
  return String(v);
}
