import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import zlib from "node:zlib";
import { SITES, matchSite, rewriteBody, siteProxy, refererFallback, proxyUpgrade } from "../server/site-proxy.js";

// A fake upstream that echoes what it received, serves a few typed bodies and accepts an upgrade.
function startUpstream() {
  const seen = [];
  const srv = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      seen.push({ method: req.method, url: req.url, host: req.headers.host, body, origin: req.headers.origin });
      if (req.url === "/page") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return res.end('<link href="/css/a.css"><script src="/js/app.js"></script><a href="//cdn.x/y">x</a>');
      }
      if (req.url === "/app.js") {
        res.writeHead(200, { "content-type": "application/javascript" });
        return res.end('fetch("/api/getFaucetConfig");new WebSocket(o+"/ws/pow");var j="/json";');
      }
      if (req.url === "/gz.js") {
        res.writeHead(200, { "content-type": "application/javascript", "content-encoding": "gzip" });
        return res.end(zlib.gzipSync('x("/api/a")'));
      }
      if (req.url === "/cfg") {
        res.writeHead(200, { "content-type": "application/json" });
        return res.end('{"faucetImage":"/images/f.jpg"}');
      }
      if (req.url === "/go") {
        res.writeHead(302, { location: "/landed" });
        return res.end();
      }
      if (req.url === "/bin") {
        res.writeHead(200, { "content-type": "image/png" });
        return res.end(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x2f, 0x61, 0x70, 0x69]));
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, url: req.url }));
    });
  });
  srv.on("upgrade", (req, socket) => {
    srv.upgraded = (srv.upgraded || []).concat(socket);
    seen.push({ upgrade: req.url, origin: req.headers.origin });
    socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n");
    socket.on("data", (d) => socket.write(Buffer.concat([Buffer.from("echo:"), d])));
  });
  return new Promise((r) => srv.listen(0, "127.0.0.1", () => r({ srv, seen, port: srv.address().port })));
}

async function startProxy(sites) {
  const mw = siteProxy(sites);
  const fb = refererFallback(sites);
  const srv = http.createServer((req, res) =>
    mw(req, res, () =>
      fb(req, res, () => {
        res.writeHead(200, { "content-type": "text/plain" });
        res.end("dapp:" + req.url);
      }),
    ),
  );
  srv.on("upgrade", proxyUpgrade(sites));
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  return { srv, base: `http://127.0.0.1:${srv.address().port}` };
}

test("site list: Base Sepolia faucet stays separate; every site has a unique prefix", () => {
  assert.ok(!SITES.some((s) => /base-sepolia/.test(s.target)));
  assert.equal(new Set(SITES.map((s) => s.prefix)).size, SITES.length);
  assert.equal(matchSite("/faucet/runes/api/x").rest, "/api/x");
  assert.equal(matchSite("/faucet/solving/health").site.target, "https://solving-faucet.onrender.com");
  assert.equal(matchSite("/solving").rest, "/");
  assert.equal(matchSite("/dojoX"), null, "prefix must end at a path boundary");
  assert.equal(matchSite("/api/health"), null, "dApp routes untouched");
});

test("rewriteBody: HTML attributes, listed roots, css url(); leaves //cdn and lookalikes alone", () => {
  const site = { prefix: "/p", rewrite: ["/api", "/ws", "/js", "/images"] };
  assert.equal(
    rewriteBody('<img src="/images/a.jpg"><a href="//cdn/x">', site, "text/html"),
    '<img src="/p/images/a.jpg"><a href="//cdn/x">',
  );
  assert.equal(
    rewriteBody("f(\"/api/x\");g('/ws/pow');h(`/js`)", site, "application/javascript"),
    "f(\"/p/api/x\");g('/p/ws/pow');h(`/p/js`)",
  );
  assert.equal(rewriteBody('"/json" "/apix" "/p/api/y"', site, "application/javascript"), '"/json" "/apix" "/p/api/y"');
  assert.equal(rewriteBody("a{background:url(/images/b.png)}", site, "text/css"), "a{background:url(/p/images/b.png)}");
});

test("proxy: prefix stripped, query kept, host set to upstream, /prefix redirects to /prefix/", async () => {
  const up = await startUpstream();
  const sites = [{ prefix: "/meta", target: `http://127.0.0.1:${up.port}` }];
  const px = await startProxy(sites);
  try {
    const r = await fetch(`${px.base}/meta/api/dojo-pass/base/edition/1?x=1`);
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ok: true, url: "/api/dojo-pass/base/edition/1?x=1" });
    assert.equal(up.seen.at(-1).host, `127.0.0.1:${up.port}`);
    const red = await fetch(`${px.base}/meta?a=b`, { redirect: "manual" });
    assert.equal(red.status, 301);
    assert.equal(red.headers.get("location"), "/meta/?a=b");
    assert.equal(await (await fetch(`${px.base}/other`)).text(), "dapp:/other", "non-matching paths fall through");
  } finally {
    px.srv.closeAllConnections();
    px.srv.close();
    up.srv.closeAllConnections();
    up.srv.close();
  }
});

test("proxy: rewrites HTML/JS/JSON (incl. gzip) for rewrite sites; binary and redirects handled", async () => {
  const up = await startUpstream();
  const sites = [
    {
      prefix: "/faucet/runes",
      target: `http://127.0.0.1:${up.port}`,
      rewrite: ["/api", "/ws", "/css", "/js", "/images"],
      ws: true,
    },
  ];
  const px = await startProxy(sites);
  try {
    const html = await (await fetch(`${px.base}/faucet/runes/page`)).text();
    assert.match(html, /href="\/faucet\/runes\/css\/a\.css"/);
    assert.match(html, /src="\/faucet\/runes\/js\/app\.js"/);
    assert.match(html, /href="\/\/cdn\.x\/y"/);
    const js = await (await fetch(`${px.base}/faucet/runes/app.js`)).text();
    assert.equal(
      js,
      'fetch("/faucet/runes/api/getFaucetConfig");new WebSocket(o+"/faucet/runes/ws/pow");var j="/json";',
    );
    const gz = await fetch(`${px.base}/faucet/runes/gz.js`);
    assert.equal(await gz.text(), 'x("/faucet/runes/api/a")');
    assert.equal(gz.headers.get("content-encoding"), null);
    assert.deepEqual(await (await fetch(`${px.base}/faucet/runes/cfg`)).json(), {
      faucetImage: "/faucet/runes/images/f.jpg",
    });
    const bin = Buffer.from(await (await fetch(`${px.base}/faucet/runes/bin`)).arrayBuffer());
    assert.deepEqual([...bin], [0x89, 0x50, 0x4e, 0x47, 0x2f, 0x61, 0x70, 0x69], "binary untouched");
    const go = await fetch(`${px.base}/faucet/runes/go`, { redirect: "manual" });
    assert.equal(go.headers.get("location"), "/faucet/runes/landed");
  } finally {
    px.srv.closeAllConnections();
    px.srv.close();
    up.srv.closeAllConnections();
    up.srv.close();
  }
});

test("proxy: POST bodies stream through untouched; origin is rewritten to the upstream", async () => {
  const up = await startUpstream();
  const sites = [{ prefix: "/faucet/solving", target: `http://127.0.0.1:${up.port}` }];
  const px = await startProxy(sites);
  try {
    const r = await fetch(`${px.base}/faucet/solving/drip`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://bushido-dapp.onrender.com" },
      body: JSON.stringify({ address: "0xabc" }),
    });
    assert.equal(r.status, 200);
    const last = up.seen.at(-1);
    assert.equal(last.method, "POST");
    assert.equal(last.url, "/drip");
    assert.equal(last.body, '{"address":"0xabc"}');
    assert.equal(last.origin, `http://127.0.0.1:${up.port}`);
  } finally {
    px.srv.closeAllConnections();
    px.srv.close();
    up.srv.closeAllConnections();
    up.srv.close();
  }
});

test("proxy: upstream down -> 502 JSON with a retry hint", async () => {
  const dead = await new Promise((r) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => r(p));
    });
  });
  const px = await startProxy([{ prefix: "/dojo", target: `http://127.0.0.1:${dead}` }]);
  try {
    const r = await fetch(`${px.base}/dojo/`);
    assert.equal(r.status, 502);
    assert.match((await r.json()).error, /\/dojo is unavailable/);
  } finally {
    px.srv.closeAllConnections();
    px.srv.close();
  }
});

test("referer fallback: a root path requested by a proxied rewrite page goes to that site", async () => {
  const up = await startUpstream();
  const sites = [
    { prefix: "/future", target: `http://127.0.0.1:${up.port}`, rewrite: ["/assets"] },
    { prefix: "/dojo", target: `http://127.0.0.1:${up.port}` },
  ];
  const px = await startProxy(sites);
  try {
    const hit = await fetch(`${px.base}/assets/chunk.css`, { headers: { referer: `${px.base}/future/` } });
    assert.equal(hit.status, 200);
    await hit.text();
    assert.equal(up.seen.at(-1).url, "/assets/chunk.css", "sent to the /future site with the path as requested");
    const plain = await fetch(`${px.base}/assets/chunk.css`, { headers: { referer: `${px.base}/dojo/` } });
    assert.equal(await plain.text(), "dapp:/assets/chunk.css", "only rewrite sites use the fallback");
    assert.equal(await (await fetch(`${px.base}/assets/x.js`)).text(), "dapp:/assets/x.js", "no referer: dApp");
  } finally {
    px.srv.closeAllConnections();
    px.srv.close();
    up.srv.closeAllConnections();
    up.srv.close();
  }
});

test("websocket: upgrades under a ws site reach the upstream with the prefix stripped, and bytes flow both ways", async () => {
  const up = await startUpstream();
  const sites = [{ prefix: "/faucet/runes", target: `http://127.0.0.1:${up.port}`, rewrite: ["/ws"], ws: true }];
  const px = await startProxy(sites);
  const port = px.srv.address().port;
  try {
    const reply = await new Promise((resolve, reject) => {
      const s = net.connect(port, "127.0.0.1", () => {
        s.write(
          "GET /faucet/runes/ws/pow?x=1 HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
            "Origin: https://bushido-dapp.onrender.com\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n",
        );
      });
      let buf = "";
      s.on("data", (d) => {
        buf += d.toString();
        if (buf.includes("\r\n\r\n") && !buf.includes("echo:")) s.write("ping");
        if (buf.includes("echo:ping")) {
          s.destroy();
          resolve(buf);
        }
      });
      s.on("error", reject);
      setTimeout(() => reject(new Error("timeout: " + buf)), 3000);
    });
    assert.match(reply, /^HTTP\/1\.1 101/);
    const u = up.seen.find((x) => x.upgrade);
    assert.equal(u.upgrade, "/ws/pow?x=1");
    assert.equal(u.origin, `http://127.0.0.1:${up.port}`);
    const other = await new Promise((resolve) => {
      const s = net.connect(port, "127.0.0.1", () =>
        s.write("GET /meta/ws HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n"),
      );
      s.on("close", () => resolve("closed"));
      s.on("data", () => resolve("data"));
    });
    assert.equal(other, "closed", "non-ws sites refuse upgrades");
  } finally {
    for (const s of up.srv.upgraded || []) s.destroy();
    px.srv.closeAllConnections();
    px.srv.close();
    up.srv.closeAllConnections();
    up.srv.close();
  }
});
