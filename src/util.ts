import { homedir } from "node:os";
import { join } from "node:path";

export class LidaError extends Error {}

export function expandHome(p: string): string {
  if (p === "~") return homedir();
  if (p.startsWith("~/")) return join(homedir(), p.slice(2));
  return p;
}

/** Data directory: $LIDA_HOME or ~/lida. */
export function lidaHome(): string {
  return expandHome(process.env.LIDA_HOME || "~/lida");
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** 2026-12-17 in local time. */
export function today(d = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 2026-12-17T14:02:00-03:00 in local time. */
export function nowIso(d = new Date()): string {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? "+" : "-";
  const abs = Math.abs(off);
  return (
    `${today(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  );
}

/** 2026-12-17 09:10, used in log lines. */
export function logStamp(d = new Date()): string {
  return `${today(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function slugify(text: string, max = 40): string {
  const slug = text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (slug.length <= max) return slug;
  const cut = slug.slice(0, max);
  const lastDash = cut.lastIndexOf("-");
  return lastDash > 0 ? cut.slice(0, lastDash) : cut;
}
