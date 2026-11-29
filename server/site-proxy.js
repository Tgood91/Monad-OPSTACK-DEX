// One URL for the Bushido sites: path-prefix reverse proxy to the other Render services.
//
// bushido-dapp.onrender.com/dojo/          -> bushido-dojo.onrender.com
// bushido-dapp.onrender.com/meta/          -> dojo-pass-traits.onrender.com (badge and Torii metadata)
// bushido-dapp.onrender.com/faucet/runes/  -> runes-pow-faucet.onrender.com (HTTP and its WebSockets)
// bushido-dapp.onrender.com/faucet/solving/-> solving-faucet.onrender.com
// bushido-dapp.onrender.com/solving/       -> solving.onrender.com
// bushido-dapp.onrender.com/future/        -> bushido-future.onrender.com
// The Base Sepolia PoW faucet stays on its own URL (owner's choice).
//
// Sites that use absolute paths (/api, /js, /assets ...) get their HTML, JS, CSS and JSON rewritten so those paths
// carry the prefix. Anything that still slips through (a path built at run time) is caught by refererFallback,
// which sends unknown root requests coming from a proxied page back to that page's site.
// Must be mounted before express.json(), so request bodies are streamed through untouched.
// Only Node built-ins; no secrets are added or forwarded beyond what the browser sent.
import http from "node:http";
import https from "node:https";
import tls from "node:tls";
import net from "node:net";
import zlib from "node:zlib";

export const SITES = [
  { prefix: "/dojo", target: "https://bushido-dojo.onrender.com" },
  { prefix: "/meta", target: "https://dojo-pass-traits.onrender.com" },
  {
    prefix: "/faucet/runes",
    target: "https://runes-pow-faucet.onrender.com",
    rewrite: ["/api", "/ws", "/css", "/js", "/images", "/favicon", "/site.webmanifest"],
    ws: true,
  },
  { prefix: "/faucet/solving", target: "https://solving-faucet.onrender.com" },
  { prefix: "/solving", target: "https://solving.onrender.com" },
  { prefix: "/future", target: "https://bushido-future.onrender.com", rewrite: ["/assets"] },
];

const HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "host",
]);
const TEXT =
  /^(text\/html|text\/css|application\/javascript|text\/javascript|application\/json|application\/manifest\+json)/i;
const MAX_REWRITE_BYTES = 8 * 1024 * 1024;
const TIMEOUT_MS = 60_000; // free Render services can take ~20 s to wake

export function matchSite(pathname, sites = SITES) {
  for (const s of sites) {
    if (pathname === s.prefix || pathname.startsWith(s.prefix + "/")) {
      return { site: s, rest: pathname.slice(s.prefix.length) || "/" };
    }
  }
  return null;
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Prefix absolute paths: HTML attributes always; listed roots in any text (quoted strings, css url()). */
export function rewriteBody(text, site, contentType) {
  let out = text;
  if (/html/i.test(contentType)) {
    out = out.replace(/\b(src|href|action|content)=(["'])\/(?!\/)/gi, `$1=$2${site.prefix}/`);
  }
  for (const root of site.rewrite || []) {
    const re = new RegExp(`(["'\`(=])${esc(root)}(?=[/"'\`?#)\\s]|$)`, "g");
    out = out.replace(re, `$1${site.prefix}${root}`);
  }
  // undo double prefixes the HTML rule and a root rule might both have applied
  return out.split(`${site.prefix}${site.prefix}/`).join(`${site.prefix}/`);
}

function rewriteLocation(loc, site) {
  if (!loc) return loc;
  if (loc.startsWith(site.target)) return site.prefix + (loc.slice(site.target.length) || "/");
  if (loc.startsWith("/") && !loc.startsWith("//")) return site.prefix + loc;
  return loc;
}

function forwardHeaders(req, site, rewriting) {
  const t = new URL(site.target);
  const h = {};
  for (const [k, v] of Object.entries(req.headers)) if (!HOP.has(k.toLowerCase())) h[k] = v;
  h.host = t.host;
  h["x-forwarded-host"] = req.headers.host || "";
  h["x-forwarded-proto"] = req.headers["x-forwarded-proto"] || (req.socket.encrypted ? "https" : "http");
  h["x-forwarded-prefix"] = site.prefix;
  if (h.origin) h.origin = t.origin;
  if (h.referer) h.referer = t.origin + "/";
  if (rewriting) h["accept-encoding"] = "gzip, identity";
  return h;
}

function proxyTo(site, rest, req, res) {
  const t = new URL(site.target);
  const lib = t.protocol === "https:" ? https : http;
  const qs = req.url.includes("?") ? req.url.slice(req.url.indexOf("?")) : "";
  const up = lib.request(
    {
      protocol: t.protocol,
      hostname: t.hostname,
      port: t.port || undefined,
      method: req.method,
      path: rest + qs,
      headers: forwardHeaders(req, site, Boolean(site.rewrite)),
      timeout: TIMEOUT_MS,
    },
    (ur) => {
      const headers = {};
      for (const [k, v] of Object.entries(ur.headers)) if (!HOP.has(k.toLowerCase())) headers[k] = v;
      if (headers.location) headers.location = rewriteLocation(headers.location, site);
      const ct = String(ur.headers["content-type"] || "");
      if (!site.rewrite || !TEXT.test(ct) || req.method === "HEAD") {
        res.writeHead(ur.statusCode || 502, headers);
        ur.pipe(res);
        return;
      }
      const chunks = [];
      let size = 0;
      ur.on("data", (c) => {
        size += c.length;
        if (size <= MAX_REWRITE_BYTES) chunks.push(c);
      });
      ur.on("end", () => {
        let buf = Buffer.concat(chunks);
        if (/gzip/i.test(String(ur.headers["content-encoding"] || ""))) buf = zlib.gunzipSync(buf);
        const body = Buffer.from(rewriteBody(buf.toString("utf8"), site, ct), "utf8");
        delete headers["content-encoding"];
        delete headers["content-length"];
        delete headers.etag;
        headers["content-length"] = String(body.length);
        res.writeHead(ur.statusCode || 502, headers);
        res.end(body);
      });
      ur.on("error", () => res.destroy());
    },
  );
  up.on("timeout", () => up.destroy(new Error("upstream timeout")));
  up.on("error", (e) => {
    if (res.headersSent) return res.destroy();
    res.writeHead(502, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(
      JSON.stringify({ error: `${site.prefix} is unavailable (${e.message}); it may be waking up, retry shortly` }),
    );
  });
  req.pipe(up);
}

/** Express middleware: proxy anything under a site prefix. "/dojo" -> "/dojo/" so relative links resolve. */
export function siteProxy(sites = SITES) {
  return (req, res, next) => {
    const pathname = req.url.split("?")[0];
    const m = matchSite(pathname, sites);
    if (!m) return next();
    if (pathname === m.site.prefix && (req.method === "GET" || req.method === "HEAD")) {
      const qs = req.url.includes("?") ? req.url.slice(req.url.indexOf("?")) : "";
      res.writeHead(301, { location: m.site.prefix + "/" + qs });
      return res.end();
    }
    proxyTo(m.site, m.rest, req, res);
  };
}

/** Safety net, mounted after the dApp's own static files: a root path requested by a proxied page goes to its site. */
export function refererFallback(sites = SITES) {
  return (req, res, next) => {
    const ref = req.headers.referer;
    if (!ref) return next();
    let refPath;
    try {
      refPath = new URL(ref).pathname;
    } catch {
      return next();
    }
    const m = matchSite(refPath, sites);
    if (!m || !m.site.rewrite) return next();
    proxyTo(m.site, req.url.split("?")[0], req, res);
  };
}

/** WebSocket pass-through for sites with ws: true. Attach with server.on("upgrade", proxyUpgrade()). */
export function proxyUpgrade(sites = SITES) {
  return (req, socket, head) => {
    const pathname = (req.url || "").split("?")[0];
    const m = matchSite(pathname, sites);
    if (!m || !m.site.ws) return socket.destroy();
    const t = new URL(m.site.target);
    const port = Number(t.port) || (t.protocol === "https:" ? 443 : 80);
    const qs = req.url.includes("?") ? req.url.slice(req.url.indexOf("?")) : "";
    const upstream =
      t.protocol === "https:"
        ? tls.connect({ host: t.hostname, port, servername: t.hostname })
        : net.connect({ host: t.hostname, port });
    const lines = [`GET ${m.rest}${qs} HTTP/1.1`, `Host: ${t.host}`];
    for (const [k, v] of Object.entries(req.headers)) {
      const key = k.toLowerCase();
      if (key === "host") continue;
      if (key === "origin") lines.push(`Origin: ${t.origin}`);
      else lines.push(`${k}: ${Array.isArray(v) ? v.join(", ") : v}`);
    }
    upstream.once(t.protocol === "https:" ? "secureConnect" : "connect", () => {
      upstream.write(lines.join("\r\n") + "\r\n\r\n");
      if (head && head.length) upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    const close = () => {
      upstream.destroy();
      socket.destroy();
    };
    upstream.on("error", close);
    socket.on("error", close);
    upstream.setTimeout(TIMEOUT_MS, () => upstream.bytesRead === 0 && close());
  };
}
