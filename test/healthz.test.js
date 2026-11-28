import { test } from "node:test";
import assert from "node:assert/strict";
import { createHealthz } from "../server/healthz.js";

function fakeRes() {
  const r = { statusCode: 0, headers: {}, body: null };
  r.status = (c) => ((r.statusCode = c), r);
  r.set = (k, v) => ((r.headers[k] = v), r);
  r.json = (b) => ((r.body = b), r);
  return r;
}

test("healthz: 200 when the built site exists, never cached", () => {
  const handler = createHealthz({
    distDir: "/app/dist",
    fsImpl: { existsSync: (p) => p === "/app/dist/index.html" },
    now: () => 61_000,
    startedAt: 0,
    commit: "abcdef1234",
  });
  const res = fakeRes();
  handler({}, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers["Cache-Control"], "no-store");
  assert.deepEqual(res.body.checks, { server: "ok", site: "ok" });
  assert.equal(res.body.ok, true);
  assert.equal(res.body.uptimeSeconds, 61);
  assert.equal(res.body.commit, "abcdef1");
});

test("healthz: 503 when dist/index.html is missing", () => {
  const handler = createHealthz({ distDir: "/app/dist", fsImpl: { existsSync: () => false } });
  const res = fakeRes();
  handler({}, res);
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.ok, false);
  assert.match(res.body.checks.site, /missing/);
});

test("healthz: returns no secrets or key values", () => {
  process.env.ZERION_API_KEY = "zk_should_never_appear";
  const handler = createHealthz({ distDir: "/app/dist", fsImpl: { existsSync: () => true }, commit: null });
  const res = fakeRes();
  handler({}, res);
  assert.equal(JSON.stringify(res.body).includes("zk_should_never_appear"), false);
  assert.equal(res.body.commit, null);
  delete process.env.ZERION_API_KEY;
});
