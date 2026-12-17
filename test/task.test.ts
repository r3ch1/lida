import assert from "node:assert/strict";
import { test } from "node:test";
import { appendLog, newBody, normalizeId, parseTask, serializeTask, type Task } from "../src/task.ts";
import { slugify } from "../src/util.ts";

const sample: Task = {
  meta: {
    id: "LD-0042", title: "Fix interest calc: café # statement", source: "azure-x",
    external_id: "1234", external_url: "https://dev.azure.com/x/1234", status: "doing",
    priority: 2, repos: ["billing-api", "statement-web"], branch: "feat/LD-0042-interest-calc",
    parent: null, created: "2026-12-17", updated: "2026-12-17T14:02:00-03:00", synced_at: null,
  },
  body: newBody("Description from the source"),
};

test("serialize -> parse keeps every field", () => {
  const back = parseTask(serializeTask(sample));
  assert.deepEqual(back.meta, sample.meta);
  assert.equal(back.body, sample.body);
});

test("numeric external_id stays a string and dates do not become Date", () => {
  const text = serializeTask(sample);
  assert.match(text, /^external_id: "1234"$/m);
  assert.match(text, /^repos: \[billing-api, statement-web\]$/m);
  const back = parseTask(text);
  assert.equal(typeof back.meta.external_id, "string");
  assert.equal(back.meta.created, "2026-12-17");
});

test("unknown fields are preserved", () => {
  const text = serializeTask(sample).replace("synced_at: null", "synced_at: null\nestimate: 3h");
  const again = parseTask(serializeTask(parseTask(text)));
  assert.equal(again.meta.estimate, "3h");
});

test("parse rejects files without frontmatter or with an invalid status", () => {
  assert.throws(() => parseTask("# no frontmatter"), /missing frontmatter/);
  assert.throws(() => parseTask("---\nid: LD-1\ntitle: x\nstatus: talvez\n---\n"), /unknown status/);
});

test("appendLog inserts at the end of the Log section, even with a section after it", () => {
  let body = newBody();
  body = appendLog(body, "a");
  body = appendLog(body, "b");
  assert.match(body, /## Log\n- a\n- b\n$/);
  const withAfter = "\n## Log\n- a\n\n## Extra\ntext\n";
  assert.equal(appendLog(withAfter, "b"), "\n## Log\n- a\n- b\n\n## Extra\ntext\n");
  assert.match(appendLog("\n## Context\n", "x"), /## Log\n- x\n$/);
});

test("normalizeId and slugify", () => {
  assert.equal(normalizeId("42"), "LD-0042");
  assert.equal(normalizeId("ld-7"), "LD-0007");
  assert.throws(() => normalizeId("abc"));
  assert.equal(slugify("Fix café crème calculation!"), "fix-cafe-creme-calculation");
  assert.ok(slugify("word ".repeat(20)).length <= 40);
});
