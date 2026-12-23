#!/usr/bin/env node
// A minimal lida source adapter: serves tasks from a JSON file and only logs start, done and comment.
// Config:
//   - id: sample
//     adapter: /path/to/lida/examples/static-adapter.mjs
//     query: { file: ~/sample-tasks.json }
// The file holds tasks in the import format, with or without "source" (it is filled in).
import { readFileSync } from "node:fs";
import { homedir } from "node:os";

const req = JSON.parse(readFileSync(0, "utf8"));
const source = req.source ?? {};
const fail = (msg) => {
  process.stderr.write(`static-adapter: ${msg}\n`);
  process.exit(1);
};

if (req.op === "list") {
  const file = String(source.query?.file ?? "").replace(/^~(?=\/|$)/, homedir());
  if (!file) fail("query.file is missing");
  const tasks = JSON.parse(readFileSync(file, "utf8"));
  if (!Array.isArray(tasks)) fail(`${file} must hold an array`);
  process.stdout.write(`${JSON.stringify(tasks.map((t) => ({ ...t, source: source.id })), null, 2)}\n`);
} else if (["start", "done", "comment"].includes(req.op)) {
  if (!req.external_id) fail("external_id is missing");
  const change = req.op === "comment" ? "" : JSON.stringify(req.op === "start" ? source.on_start : source.on_done);
  process.stderr.write(`static-adapter: ${req.op} ${req.external_id} ${change ?? ""}${req.comment ? " with a comment" : ""}\n`);
  process.stdout.write(`${JSON.stringify({ ok: true })}\n`);
} else {
  fail(`unknown op: ${req.op}`);
}
