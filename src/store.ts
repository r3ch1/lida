import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { type Task, ID_RE, formatId, parseTask, serializeTask } from "./task.ts";
import { LidaError } from "./util.ts";

export class Store {
  readonly home: string;
  constructor(home: string) {
    this.home = home;
  }

  get tasksDir(): string {
    return join(this.home, "tasks");
  }

  taskPath(id: string): string {
    return join(this.tasksDir, `${id}.md`);
  }

  rel(path: string): string {
    return relative(this.home, path);
  }

  /** Every id already used, archived ones included, so a number is never reused. */
  private usedNumbers(): number[] {
    const nums: number[] = [];
    const walk = (dir: string) => {
      if (!existsSync(dir)) return;
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) walk(join(dir, entry.name));
        else {
          const m = ID_RE.exec(entry.name.replace(/\.md$/, ""));
          if (m) nums.push(Number(m[1]));
        }
      }
    };
    walk(this.tasksDir);
    walk(join(this.home, "archive"));
    return nums;
  }

  nextId(): string {
    return formatId(Math.max(0, ...this.usedNumbers()) + 1);
  }

  exists(id: string): boolean {
    return existsSync(this.taskPath(id));
  }

  read(id: string): Task {
    const path = this.taskPath(id);
    if (!existsSync(path)) throw new LidaError(`task ${id} not found`);
    return parseTask(readFileSync(path, "utf8"), `${id}.md`);
  }

  write(task: Task): string {
    mkdirSync(this.tasksDir, { recursive: true });
    const path = this.taskPath(task.meta.id);
    writeFileSync(path, serializeTask(task));
    return path;
  }

  list(): Task[] {
    if (!existsSync(this.tasksDir)) return [];
    return readdirSync(this.tasksDir)
      .filter((f) => ID_RE.test(f.replace(/\.md$/, "")) && f.endsWith(".md"))
      .sort()
      .map((f) => parseTask(readFileSync(join(this.tasksDir, f), "utf8"), f));
  }
}

export function writeIfMissing(path: string, content: string): boolean {
  if (existsSync(path)) return false;
  writeFileSync(path, content);
  return true;
}
