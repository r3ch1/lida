import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse, stringify } from "yaml";
import { LidaError } from "./util.ts";

/**
 * days/YYYY-MM-DD.md: the lists live in the frontmatter; the body is rendered from
 * them on every write, so it is only for reading. lida is the only writer.
 */
export interface Day {
  date: string;
  opened: string;
  closed: string | null;
  /** Unfinished work found when the day was opened (status today or doing). */
  carried_over: string[];
  /** Tasks chosen for the day with `lida plan`. */
  planned: string[];
  /** Filled by `lida day close`. */
  done: string[];
  pending: string[];
  blocked: string[];
  summary: string | null;
}

const DATE_RE = /^(\d{4}-\d{2}-\d{2})\.md$/;

export function daysDir(home: string): string {
  return join(home, "days");
}

export function dayPath(home: string, date: string): string {
  return join(daysDir(home), `${date}.md`);
}

export function readDay(home: string, date: string): Day | null {
  const path = dayPath(home, date);
  if (!existsSync(path)) return null;
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(readFileSync(path, "utf8"));
  if (!m) throw new LidaError(`days/${date}.md: missing frontmatter`);
  let raw: Record<string, unknown>;
  try {
    raw = (parse(m[1]) ?? {}) as Record<string, unknown>;
  } catch (e) {
    throw new LidaError(`days/${date}.md: invalid frontmatter: ${(e as Error).message}`);
  }
  const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
  const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
  return {
    date,
    opened: str(raw.opened) ?? "",
    closed: str(raw.closed),
    carried_over: list(raw.carried_over),
    planned: list(raw.planned),
    done: list(raw.done),
    pending: list(raw.pending),
    blocked: list(raw.blocked),
    summary: str(raw.summary),
  };
}

/** The most recent day file before `date`, if any. */
export function previousDay(home: string, date: string): Day | null {
  const dir = daysDir(home);
  if (!existsSync(dir)) return null;
  const earlier = readdirSync(dir)
    .map((f) => DATE_RE.exec(f)?.[1])
    .filter((d): d is string => Boolean(d) && (d as string) < date)
    .sort();
  const last = earlier.at(-1);
  return last ? readDay(home, last) : null;
}

export function writeDay(home: string, day: Day, title: (id: string) => string): string {
  mkdirSync(daysDir(home), { recursive: true });
  // ids are plain (LD-0001), so lists go inline: planned: [LD-0001, LD-0002]
  const yaml = Object.entries(day)
    .map(([k, v]) => (Array.isArray(v) ? `${k}: [${v.join(", ")}]\n` : stringify({ [k]: v }, { lineWidth: 0 })))
    .join("");
  const section = (heading: string, ids: string[]) =>
    `## ${heading}\n${ids.map((id) => `- ${title(id)}\n`).join("")}`;
  const parts = [
    `# ${day.date}\n`,
    section("Carried over", day.carried_over),
    section("Plan", day.planned),
  ];
  if (day.closed) {
    parts.push(section("Done", day.done), section("Continues", day.pending), section("Blocked", day.blocked));
    parts.push(`## Summary\n${day.summary ? `${day.summary.trim()}\n` : ""}`);
  }
  const path = dayPath(home, day.date);
  writeFileSync(path, `---\n${yaml}---\n${parts.join("\n")}`);
  return path;
}

export function addUnique(list: string[], ids: string[]): string[] {
  return [...list, ...ids.filter((id) => !list.includes(id))];
}
