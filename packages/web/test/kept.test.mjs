// SPDX-License-Identifier: GPL-3.0-only
// Talaris's own files, kept by the browser and asked about (server.mjs, sendFile).  node --test packages/web/test/*.test.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The function itself, out of the server (which listens as it is imported): its text, run with what it uses.
const src = readFileSync(new URL("../src/server.mjs", import.meta.url), "utf8");
const from = src.indexOf("const bareTag"), to = src.indexOf("/** A file from a folder, never outside it. */");
assert.ok(from > 0 && to > from);
const fs = await import("node:fs"), path = await import("node:path");
const sendFile = new Function("statSync", "readFileSync", "extname", "TYPES", "SECURITY", "send", `${src.slice(from, to)}; return sendFile;`)(
  fs.statSync, fs.readFileSync, path.extname, { ".css": "text/css" }, { "cache-control": "no-store", "x-content-type-options": "nosniff" },
  (res, status, body, type, extra) => { res.writeHead(status, { "cache-control": "no-store", "content-type": type, ...extra }); res.end(body); });
const dir = fs.mkdtempSync(path.join((await import("node:os")).tmpdir(), "kept-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const file = path.join(dir, "a.css");
fs.writeFileSync(file, "a{}");
const get = (tag) => { const r = {}; sendFile({ headers: tag ? { "if-none-match": tag } : {} }, { writeHead: (s, h) => Object.assign(r, { status: s, headers: h }), end: (b) => { r.body = b; } }, file); return r; };

test("sent whole the first time, to be kept by the browser alone and asked about each time", () => {
  const r = get();
  assert.equal(r.status, 200);
  assert.equal(String(r.body), "a{}");
  assert.equal(r.headers["cache-control"], "private, no-cache");
  assert.match(r.headers.etag, /^W\/"/);
});

test("the same still: nothing sent again, whatever a compressing proxy did to the tag", () => {
  const { etag } = get().headers;
  for (const t of [etag, etag.slice(2), etag.replace(/"$/, '-zstd"'), etag.slice(2).replace(/"$/, '-gzip"'), `"other", ${etag}`]) {
    const r = get(t);
    assert.equal(r.status, 304, t);
    assert.equal(r.body, undefined);
  }
});

test("changed: sent whole again", () => {
  const { etag } = get().headers;
  fs.writeFileSync(file, "a{color:red}");
  const r = get(etag);
  assert.equal(r.status, 200);
  assert.equal(String(r.body), "a{color:red}");
});
