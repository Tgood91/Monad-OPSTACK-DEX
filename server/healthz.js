// GET /healthz: a real liveness/readiness check for Render's health check.
//
// Healthy (200) means this process is serving and the built site exists. It deliberately does NOT call
// upstream APIs (Uniswap, Zerion, RPCs): an outage there must not make Render restart a healthy server.
// Which provider keys are set and which sources are off is on /api/health. No secrets are ever returned.
import fs from "node:fs";
import path from "node:path";

export function createHealthz({
  distDir,
  fsImpl = fs,
  now = () => Date.now(),
  startedAt = Date.now(),
  commit = process.env.RENDER_GIT_COMMIT,
} = {}) {
  const indexHtml = path.join(distDir, "index.html");
  return (_req, res) => {
    const site = fsImpl.existsSync(indexHtml);
    const ok = site;
    res
      .status(ok ? 200 : 503)
      .set("Cache-Control", "no-store")
      .json({
        ok,
        checks: { server: "ok", site: site ? "ok" : "missing dist/index.html (run npm run build)" },
        uptimeSeconds: Math.floor((now() - startedAt) / 1000),
        commit: commit ? String(commit).slice(0, 7) : null,
        time: new Date(now()).toISOString(),
      });
  };
}
