// GET /api/warriors: every warrior in the Dojo (BushidoProtocol on Monad), with its live numbers.
//
// Who is in the Dojo comes from WarriorInitiated logs. Monad's public RPCs refuse log ranges over ~100 blocks
// and the Dojo spans millions, so the list is:
//   - the seed file (server/data/warriors-seed.json, read from the logs when the roster was built), plus
//   - newer warriors from Etherscan v2 getLogs (chainid 143) when ETHERSCAN_API_KEY is set in the server env.
// Without the key the roster still works, it just stops at the seed. Each warrior's numbers are read live with
// warriors(address) through the same public RPCs the Dojo card uses. Cached for two minutes.
import { readFileSync } from "node:fs";
import { DOJO, SEL, decodeWarrior, ethCall } from "../src/dojo/dojo-core.js";

export const WARRIOR_INITIATED = "0x8d460b1a8d908f4a98d13d345fbcaac1b9f8ec50e32392b2900e4884ab6052bf"; // keccak("WarriorInitiated(address,uint256)")
const SEED = JSON.parse(readFileSync(new URL("./data/warriors-seed.json", import.meta.url), "utf8"));
const ADDR = /^0x[0-9a-f]{40}$/;

/** New warriors from Etherscan v2 (Monad, chainid 143), from `fromBlock` on. Throws on an API error. */
export async function warriorsFromLogs({ apiKey, fromBlock, fetchImpl = fetch, contract = DOJO.warrior }) {
  const out = [];
  for (let page = 1; page <= 10; page++) {
    const q = new URLSearchParams({
      chainid: "143",
      module: "logs",
      action: "getLogs",
      address: contract,
      topic0: WARRIOR_INITIATED,
      fromBlock: String(fromBlock),
      toBlock: "latest",
      page: String(page),
      offset: "1000",
      apikey: apiKey,
    });
    const r = await fetchImpl(`https://api.etherscan.io/v2/api?${q}`, { signal: AbortSignal.timeout(8000) });
    const j = await r.json();
    if (j.status !== "1") {
      if (/no records found/i.test(String(j.message))) break;
      throw new Error(`Etherscan: ${String(j.result || j.message).slice(0, 80)}`);
    }
    for (const l of j.result) {
      const address =
        "0x" +
        String(l.topics?.[1] || "")
          .slice(26)
          .toLowerCase();
      if (ADDR.test(address)) out.push({ address, block: parseInt(l.blockNumber, 16) || Number(l.blockNumber) });
    }
    if (j.result.length < 1000) break;
  }
  return out;
}

export function createWarriors({
  apiKey = process.env.ETHERSCAN_API_KEY || "",
  seed = SEED,
  fetchImpl = fetch,
  rpcs = DOJO.rpcs,
  now = () => Date.now(),
  ttlMs = 120_000,
} = {}) {
  let cache = null;
  let inflight = null;

  async function build() {
    const byAddr = new Map(
      seed.warriors.map((w) => [w.address.toLowerCase(), { address: w.address.toLowerCase(), block: w.block }]),
    );
    let source = "seed";
    let note = apiKey
      ? ""
      : "Showing warriors up to the last roster update; newer ones appear once the server has an Etherscan key.";
    if (apiKey) {
      try {
        for (const w of await warriorsFromLogs({ apiKey, fromBlock: seed.scannedTo + 1, fetchImpl })) {
          if (!byAddr.has(w.address)) byAddr.set(w.address, w);
        }
        source = "live";
      } catch (e) {
        note = `Newest warriors unavailable (${e.message}); showing the saved list.`;
      }
    }
    const warriors = [];
    for (const w of [...byAddr.values()].sort((a, b) => a.block - b.block)) {
      try {
        const s = decodeWarrior(
          await ethCall(DOJO.warrior, SEL.warriors + w.address.slice(2).padStart(64, "0"), { fetchImpl, rpcs }),
        );
        if (!s.registered) continue; // left the Dojo
        // Contract names: honor and reputation (the card labels them Vitality and Focus), achievements.
        warriors.push({
          address: w.address,
          block: w.block,
          level: s.level,
          honor: s.vitality,
          reputation: s.focus,
          achievements: s.streak,
          createdAt: s.birth,
          lastActivity: s.last,
        });
      } catch {
        warriors.push({ address: w.address, block: w.block, unread: true });
      }
    }
    return {
      contract: DOJO.warrior,
      chainId: DOJO.chainId,
      source,
      note,
      count: warriors.length,
      warriors,
      at: new Date(now()).toISOString(),
    };
  }

  async function list() {
    if (cache && now() - cache.at < ttlMs) return cache.value;
    inflight ||= build().finally(() => (inflight = null));
    const value = await inflight;
    // Don't keep a list where every read failed (an RPC blip): try again on the next request.
    if (!value.warriors.length || value.warriors.some((w) => !w.unread)) cache = { at: now(), value };
    return value;
  }

  return {
    list,
    route: async (_req, res) => {
      try {
        res.set("Cache-Control", "public, max-age=60");
        res.json(await list());
      } catch (e) {
        res.status(502).json({ error: "Could not read the Dojo right now." });
      }
    },
  };
}
