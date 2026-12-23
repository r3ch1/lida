import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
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

  get archiveDir(): string {
    return join(this.home, "archive");
  }

  /** Where the task's file is: tasks/, or archive/<year>/ once archived. A new task goes to tasks/. */
  taskPath(id: string): string {
    const path = join(this.tasksDir, `${id}.md`);
    if (existsSync(path)) return path;
    return this.archiveYears().map((y) => join(this.archiveDir, y, `${id}.md`)).find((p) => existsSync(p)) ?? path;
  }

  private archiveYears(): string[] {
    if (!existsSync(this.archiveDir)) return [];
    return readdirSync(this.archiveDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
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
    walk(this.archiveDir);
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

  /** Writes the task where it already lives, so an archived task stays archived. */
  write(task: Task): string {
    mkdirSync(this.tasksDir, { recursive: true });
    const path = this.taskPath(task.meta.id);
    writeFileSync(path, serializeTask(task));
    return path;
  }

  /** The tasks in tasks/. Archived ones are only in listArchived(). */
  list(): Task[] {
    return this.readDir(this.tasksDir);
  }

  listArchived(): Task[] {
    return this.archiveYears().flatMap((y) => this.readDir(join(this.archiveDir, y)));
  }

  private readDir(dir: string): Task[] {
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((f) => ID_RE.test(f.replace(/\.md$/, "")) && f.endsWith(".md"))
      .sort()
      .map((f) => parseTask(readFileSync(join(dir, f), "utf8"), f));
  }

  /** Moves a task to archive/<year>/. Returns the old and the new path, both needed in the commit. */
  archive(id: string, year: string): string[] {
    return this.move(id, join(this.archiveDir, year));
  }

  /** Moves an archived task back to tasks/. Returns the paths it touched: none if it was not archived. */
  restore(id: string): string[] {
    return this.move(id, this.tasksDir);
  }

  private move(id: string, dir: string): string[] {
    const from = this.taskPath(id);
    const to = join(dir, `${id}.md`);
    if (from === to) return [];
    mkdirSync(dir, { recursive: true });
    renameSync(from, to);
    return [from, to];
  }
}

export function writeIfMissing(path: string, content: string): boolean {
  if (existsSync(path)) return false;
  writeFileSync(path, content);
  return true;
}
