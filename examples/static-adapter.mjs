#!/usr/bin/env node
// A minimal lida source adapter: serves tasks from a JSON file and only logs start, done and comment.
// Config:
//   - id: sample
//     adapter: /path/to/lida/examples/static-adapter.mjs
//     query: { file: ~/sample-tasks.json }
//     on_start: { status: Doing }
//     on_done:  { status: Done, comment: true }
// The file holds tasks in the import format, with or without "source" (it is filled in).
// Like any adapter, it rejects keys it does not know in on_start and on_done, and with
// "dry_run": true it only says what it would do.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";

const req = JSON.parse(readFileSync(0, "utf8"));
const source = req.source ?? {};
const fail = (msg) => {
  process.stderr.write(`static-adapter: ${msg}\n`);
  process.exit(1);
};
const reply = (data) => process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);

function checkKeys(name, block, spec) {
  for (const [k, v] of Object.entries(block ?? {})) {
    if (!(k in spec)) fail(`${name}.${k} is not a key of this source (use ${Object.keys(spec).join(", ")})`);
    if (typeof v !== spec[k]) fail(`${name}.${k} must be a ${spec[k]}`);
  }
  return block ?? {};
}
const onStart = checkKeys("on_start", source.on_start, { status: "string" });
const onDone = checkKeys("on_done", source.on_done, { status: "string", comment: "boolean" });

if (req.op === "list") {
  const file = String(source.query?.file ?? "").replace(/^~(?=\/|$)/, homedir());
  if (!file) fail("query.file is missing");
  const tasks = JSON.parse(readFileSync(file, "utf8"));
  if (!Array.isArray(tasks)) fail(`${file} must hold an array`);
  reply(tasks.map((t) => ({ ...t, source: source.id })));
} else if (["start", "done", "comment"].includes(req.op)) {
  if (!req.external_id) fail("external_id is missing");
  const text = typeof req.comment === "string" && req.comment.trim() ? req.comment : null;
  if (req.op === "comment" && !text) fail("comment is empty");
  const block = req.op === "start" ? onStart : req.op === "done" ? onDone : {};
  const actions = [
    ...(text && req.op !== "start" ? [`comment on ${req.external_id}`] : []),
    ...(block.status ? [`set the status of ${req.external_id} to "${block.status}"`] : []),
  ];
  if (req.dry_run === true) reply({ ok: true, dry_run: true, actions: actions.length ? actions : ["nothing to do at the source"] });
  else {
    process.stderr.write(`static-adapter: ${actions.join("; ") || "nothing to do"}\n`);
    reply({ ok: true });
  }
} else {
  fail(`unknown op: ${req.op}`);
}
