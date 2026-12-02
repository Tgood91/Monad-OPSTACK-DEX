import test from "node:test";
import assert from "node:assert/strict";
import { createWarriors, warriorsFromLogs, WARRIOR_INITIATED } from "../server/warriors.js";
import { warriorSvg, warriorLook, moodOf } from "../src/dojo/warrior-art.js";
import { warriorsView } from "../src/dojo/warriors-view.js";
import { DOJO, SEL } from "../src/dojo/dojo-core.js";
import { ethers } from "ethers";

const A = "0x00ea354571962afdd7e82af6ac07797206838bef";
const B = "0xba397faae1d5fe10c0356f2e585bef34577ab111";
const C = "0xd0013e8944008cda7ca8e81b3acc0f9438871745";
const word = (n) => BigInt(n).toString(16).padStart(64, "0");
const warriorHex = ({
  birth = 1_790_000_000,
  last = 1_790_000_000,
  level = 1,
  honor = 72,
  rep = 50,
  ach = 0,
  active = 1,
} = {}) => "0x" + [birth, last, level, honor, rep, ach, active].map(word).join("");
const seed = {
  scannedTo: 100,
  warriors: [
    { address: A, block: 10 },
    { address: B, block: 20 },
  ],
};

// Fake fetch: JSON-RPC eth_call answers per address; Etherscan getLogs answers `logs`.
function fakeFetch({ stats = {}, logs = null, rpcDown = false, calls = [] } = {}) {
  return async (url, init) => {
    calls.push(String(url));
    if (String(url).startsWith("https://api.etherscan.io/")) {
      return { json: async () => logs };
    }
    if (rpcDown) throw new Error("down");
    const body = JSON.parse(init.body);
    const addr = "0x" + body.params[0].data.slice(-40);
    assert.equal(body.params[0].to, DOJO.warrior);
    assert.ok(body.params[0].data.startsWith(SEL.warriors));
    return {
      ok: true,
      json: async () => ({ jsonrpc: "2.0", id: 1, result: warriorHex(stats[addr] || { active: 0 }) }),
    };
  };
}

test("topic is keccak of WarriorInitiated(address,uint256)", () => {
  assert.equal(WARRIOR_INITIATED, ethers.id("WarriorInitiated(address,uint256)"));
});

test("no Etherscan key: the seed list, each read live, with a note", async () => {
  const calls = [];
  const w = createWarriors({
    apiKey: "",
    seed,
    fetchImpl: fakeFetch({ stats: { [A]: { level: 2 }, [B]: {} }, calls }),
  });
  const r = await w.list();
  assert.equal(r.source, "seed");
  assert.match(r.note, /Etherscan key/);
  assert.deepEqual(
    r.warriors.map((x) => [x.address, x.level, x.honor, x.reputation]),
    [
      [A, 2, 72, 50],
      [B, 1, 72, 50],
    ],
  );
  assert.ok(!calls.some((u) => u.includes("etherscan")), "never calls Etherscan without a key");
});

test("with a key: adds newer warriors from the logs, from the block after the seed", async () => {
  const calls = [];
  const logs = {
    status: "1",
    message: "OK",
    result: [
      { topics: [WARRIOR_INITIATED, "0x000000000000000000000000" + C.slice(2)], blockNumber: "0x7b" },
      { topics: [WARRIOR_INITIATED, "0x000000000000000000000000" + A.slice(2)], blockNumber: "0x7c" }, // already seeded
    ],
  };
  const w = createWarriors({
    apiKey: "k",
    seed,
    fetchImpl: fakeFetch({ stats: { [A]: {}, [B]: {}, [C]: { level: 3 } }, logs, calls }),
  });
  const r = await w.list();
  assert.equal(r.source, "live");
  assert.equal(r.count, 3);
  assert.deepEqual(r.warriors.at(-1), {
    address: C,
    block: 123,
    level: 3,
    honor: 72,
    reputation: 50,
    achievements: 0,
    createdAt: 1_790_000_000,
    lastActivity: 1_790_000_000,
  });
  const q = new URL(calls.find((u) => u.includes("etherscan")));
  assert.equal(q.searchParams.get("chainid"), "143");
  assert.equal(q.searchParams.get("fromBlock"), "101");
  assert.equal(q.searchParams.get("address"), DOJO.warrior);
});

test("Etherscan error: falls back to the seed and says so", async () => {
  const w = createWarriors({
    apiKey: "k",
    seed,
    fetchImpl: fakeFetch({
      stats: { [A]: {}, [B]: {} },
      logs: { status: "0", message: "NOTOK", result: "Invalid API Key" },
    }),
  });
  const r = await w.list();
  assert.equal(r.source, "seed");
  assert.match(r.note, /Invalid API Key/);
  assert.equal(r.count, 2);
});

test('"No records found" is an empty page, not an error', async () => {
  const out = await warriorsFromLogs({
    apiKey: "k",
    fromBlock: 1,
    fetchImpl: async () => ({ json: async () => ({ status: "0", message: "No records found", result: [] }) }),
  });
  assert.deepEqual(out, []);
});

test("unregistered wallets are dropped; RPC outage marks warriors unread and is not cached", async () => {
  let now = 0;
  const ok = createWarriors({ apiKey: "", seed, fetchImpl: fakeFetch({ stats: { [A]: {} } }) });
  assert.deepEqual(
    (await ok.list()).warriors.map((x) => x.address),
    [A],
  );
  let down = true;
  const calls = [];
  const flaky = createWarriors({
    apiKey: "",
    seed,
    now: () => now,
    fetchImpl: (u, i) => fakeFetch({ stats: { [A]: {}, [B]: {} }, rpcDown: down, calls })(u, i),
  });
  const r1 = await flaky.list();
  assert.ok(r1.warriors.every((x) => x.unread));
  down = false;
  const r2 = await flaky.list();
  assert.ok(
    r2.warriors.every((x) => !x.unread),
    "a failed read is retried on the next request",
  );
  const n = calls.length;
  now = 60_000;
  await flaky.list();
  assert.equal(calls.length, n, "a good list is cached");
});

test("route answers JSON, and 502 when the build throws", async () => {
  const res = () => {
    const o = { headers: {}, code: 200 };
    o.set = (k, v) => (o.headers[k] = v);
    o.status = (c) => ((o.code = c), o);
    o.json = (b) => ((o.body = b), o);
    return o;
  };
  const r = res();
  await createWarriors({ apiKey: "", seed, fetchImpl: fakeFetch({ stats: { [A]: {} } }) }).route({}, r);
  assert.equal(r.code, 200);
  assert.equal(r.body.count, 1);
  const bad = res();
  await createWarriors({ apiKey: "", seed: { scannedTo: 0, warriors: null }, fetchImpl: fakeFetch() }).route({}, bad);
  assert.equal(bad.code, 502);
});

test("the shipped seed holds checksummable addresses for the live contract", async () => {
  const { readFileSync } = await import("node:fs");
  const s = JSON.parse(readFileSync(new URL("../server/data/warriors-seed.json", import.meta.url)));
  assert.equal(s.contract, DOJO.warrior);
  for (const w of s.warriors) assert.equal(ethers.getAddress(w.address).toLowerCase(), w.address);
  assert.ok(s.warriors.every((w) => w.block <= s.scannedTo));
});

test("art: same wallet, same helmet; numbers change studs, crest and ring", () => {
  assert.equal(warriorSvg(A, { level: 1 }), warriorSvg(A, { level: 1 }));
  assert.notEqual(warriorSvg(A), warriorSvg(B));
  const lo = warriorLook(A, { level: 1, honor: 30, reputation: 0 });
  const hi = warriorLook(A, { level: 40, honor: 90, reputation: 100 });
  assert.deepEqual([lo.studs, hi.studs], [1, 12]);
  assert.deepEqual([lo.crestHeight, hi.crestHeight], [18, 50]);
  assert.deepEqual([lo.mood, hi.mood], ["Weary", "Radiant"]);
  assert.equal(lo.lacquer, hi.lacquer);
  assert.equal((warriorSvg(A, { level: 5 }).match(/fill="#fcd34d"/g) || []).length, 5);
  assert.deepEqual([moodOf(80), moodOf(60), moodOf(40), moodOf(0)], ["Radiant", "Ready", "Steady", "Weary"]);
});

test("art: escapes text and rejects non-addresses", () => {
  const s = warriorSvg(A, { stageKanji: "<script>" }, { title: '"><img onerror=x>' });
  assert.ok(!s.includes("<script>") && !s.includes("<img"));
  assert.throws(() => warriorSvg("0x123"), /not an address/);
});

test("view: ranked by level, honor, reputation, then join order; flags me in any case", () => {
  const now = 1_790_000_000 + 10 * 86400;
  const data = {
    note: "n",
    warriors: [
      { address: A, level: 1, honor: 72, reputation: 50, createdAt: 1_790_000_000, lastActivity: 1_790_000_000 },
      { address: B, level: 2, honor: 10, reputation: 0, createdAt: 1_790_000_000, lastActivity: 1_790_000_000 },
      { address: C, level: 1, honor: 72, reputation: 60, createdAt: 1_790_000_000, lastActivity: 1_790_000_000 },
      { address: "0x" + "1".repeat(40), unread: true },
    ],
  };
  const v = warriorsView(data, A.toUpperCase().replace("0X", "0x"), now);
  assert.deepEqual(
    v.warriors.map((w) => [w.address, w.rank]),
    [
      [B, 1],
      [C, 2],
      [A, 3],
    ],
  );
  assert.equal(v.unread, 1);
  assert.ok(v.youIn && v.warriors[2].you);
  assert.equal(v.warriors[2].days, 10);
  assert.equal(v.warriors[2].stage.name, "Samurai"); // 10 days >= 7
  assert.equal(v.warriors[0].mood, "Weary");
  assert.equal(v.note, "n");
});
