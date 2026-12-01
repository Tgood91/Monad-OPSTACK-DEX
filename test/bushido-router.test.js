import test from "node:test";
import assert from "node:assert/strict";
import { ethers } from "ethers";
import {
  BUSHIDO_ROUTERS,
  ROUTED_AGGREGATORS,
  ROUTER_ABI,
  routingBlocker,
  splitFee,
  minOutFor,
  wrapForRouter,
  withBushido,
} from "../src/dex/bushido-router.js";

const ROUTER = BUSHIDO_ROUTERS.base;
const VELORA = ROUTED_AGGREGATORS.base.velora;
const USER = "0xBA397fAae1D5Fe10C0356f2e585bef34577ab111";
const ETH = { symbol: "ETH", address: "0x4200000000000000000000000000000000000006", decimals: 18, isNative: true };
const USDC = { symbol: "USDC", address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", decimals: 6 };
const iface = new ethers.Interface(ROUTER_ABI);

test("routingBlocker: only Base, only the three routed sources, never native output", () => {
  assert.equal(routingBlocker("base", "velora", ETH, USDC), null);
  assert.equal(routingBlocker("base", "lifi", USDC, ETH), "native output not routed");
  assert.equal(routingBlocker("base", "fusion", USDC, { ...USDC }), "source not routed");
  assert.equal(routingBlocker("avalanche", "velora", ETH, USDC), "no router on this chain");
});

test("routingBlocker: BNB Chain uses the same router and the same three sources", () => {
  const BNB = { symbol: "BNB", address: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c", decimals: 18, isNative: true };
  const USDT = { symbol: "USDT", address: "0x55d398326f99059fF775485246999027B3197955", decimals: 18 };
  assert.equal(BUSHIDO_ROUTERS.bsc, BUSHIDO_ROUTERS.base);
  for (const s of ["kyberswap", "lifi", "velora"]) {
    assert.equal(ROUTED_AGGREGATORS.bsc[s], ROUTED_AGGREGATORS.base[s]);
    assert.equal(routingBlocker("bsc", s, BNB, USDT), null);
  }
  assert.equal(routingBlocker("bsc", "fusion", BNB, USDT), "source not routed");
  assert.equal(routingBlocker("bsc", "velora", USDT, BNB), "native output not routed");
});

test("splitFee matches the contract (floor) and minOutFor applies slippage", () => {
  assert.deepEqual(splitFee(1_000_000n, 30), { fee: 3000n, net: 997_000n });
  assert.deepEqual(splitFee(333n, 30), { fee: 0n, net: 333n });
  assert.deepEqual(splitFee(1000n, 0), { fee: 0n, net: 1000n });
  assert.equal(minOutFor(10_000n, 50), 9950n);
});

test("wrapForRouter encodes executeSwap with the gross amount and the router as spender", () => {
  const tx = wrapForRouter({
    chainKey: "base",
    source: "velora",
    built: { to: VELORA, data: "0xabcdef", value: 0n },
    tokenIn: USDC,
    tokenOut: ETH.address && { ...USDC, address: "0x4200000000000000000000000000000000000006" },
    amountIn: 1_000_000n,
    net: 997_000n,
    minOut: 5n,
    user: USER,
    now: 1_700_000_000_000,
  });
  assert.equal(tx.to, ROUTER);
  assert.equal(tx.spender, ROUTER);
  assert.equal(tx.value, 0n);
  const a = iface.decodeFunctionData("executeSwap", tx.data);
  assert.equal(a[0], VELORA);
  assert.equal(a[1], USDC.address);
  assert.equal(a[3], 1_000_000n);
  assert.equal(a[4], 5n);
  assert.equal(a[5], USER);
  assert.equal(a[6], 1_700_000_000n + 1200n);
  assert.equal(a[7], "0xabcdef");
});

test("wrapForRouter: native input sends the gross as value and passes address(0)", () => {
  const tx = wrapForRouter({
    chainKey: "base",
    source: "velora",
    built: { to: VELORA, data: "0x01", value: 997n },
    tokenIn: ETH,
    tokenOut: USDC,
    amountIn: 1000n,
    net: 997n,
    minOut: 1n,
    user: USER,
  });
  assert.equal(tx.value, 1000n);
  assert.equal(iface.decodeFunctionData("executeSwap", tx.data)[1], ethers.ZeroAddress);
});

test("wrapForRouter refuses a wrong target, a wrong ETH value or a zero minimum", () => {
  const base = {
    chainKey: "base",
    source: "velora",
    tokenIn: ETH,
    tokenOut: USDC,
    amountIn: 1000n,
    net: 997n,
    minOut: 1n,
    user: USER,
  };
  assert.throws(() => wrapForRouter({ ...base, built: { to: USER, data: "0x", value: 997n } }), /unexpected contract/);
  assert.throws(() => wrapForRouter({ ...base, built: { to: VELORA, data: "0x", value: 1000n } }), /wrong ETH amount/);
  assert.throws(
    () => wrapForRouter({ ...base, minOut: 0n, built: { to: VELORA, data: "0x", value: 997n } }),
    /minimum output is zero/,
  );
});

function fakeInner() {
  const calls = [];
  return {
    calls,
    async quote(...args) {
      calls.push(["quote", ...args]);
      return { source: "velora", amountOut: 10_000n, raw: {} };
    },
    async buildTx(...args) {
      calls.push(["build", ...args]);
      return { to: VELORA, data: "0x1234", value: 0n };
    },
  };
}

test("withBushido: open router quotes the net amount as the router, fee off, and builds executeSwap", async () => {
  const inner = fakeInner();
  const a = withBushido("velora", inner, { state: async () => ({ ok: true, feeBps: 30 }) });
  const q = await a.quote(
    "base",
    USDC,
    { ...USDC, address: "0x4200000000000000000000000000000000000006", symbol: "WETH" },
    1_000_000n,
    USER,
    50,
  );
  const [, , , , amt, taker, , opts] = inner.calls[0];
  assert.equal(amt, 997_000n);
  assert.equal(taker, ROUTER);
  assert.deepEqual(opts, { taker: ROUTER, noFee: true });
  assert.deepEqual(q.bushido, { router: ROUTER, feeBps: 30, fee: 3000n, net: 997_000n });
  const tx = await a.buildTx(
    {
      ...q,
      chainKey: "base",
      tokenIn: USDC,
      tokenOut: { ...USDC, address: "0x4200000000000000000000000000000000000006" },
      amountInWei: 1_000_000n,
    },
    USER,
    50,
  );
  assert.equal(inner.calls[1][2], ROUTER); // the aggregator builds for the router, not the user
  assert.equal(tx.to, ROUTER);
  assert.equal(iface.decodeFunctionData("executeSwap", tx.data)[4], 9950n);
});

test("withBushido: paused or unapproved router falls back to the direct quote", async () => {
  const inner = fakeInner();
  const a = withBushido("velora", inner, { state: async () => ({ ok: false, reason: "router paused" }) });
  const q = await a.quote(
    "base",
    USDC,
    { ...USDC, address: "0x4200000000000000000000000000000000000006" },
    1_000_000n,
    USER,
    50,
  );
  assert.equal(q.bushido, undefined);
  assert.equal(inner.calls[0][4], 1_000_000n);
  assert.equal(inner.calls[0].length, 7);
});

test("withBushido: no wallet connected quotes directly and reads nothing", async () => {
  const inner = fakeInner();
  let read = false;
  const a = withBushido("velora", inner, { state: async () => ((read = true), { ok: true, feeBps: 30 }) });
  const q = await a.quote(
    "base",
    USDC,
    { ...USDC, address: "0x4200000000000000000000000000000000000006" },
    1_000_000n,
    undefined,
    50,
  );
  assert.equal(q.bushido, undefined);
  assert.equal(read, false);
});

test("Monad: BushidoMonadRouter fee math and executeExternalSwap encoding", async () => {
  const { monadFeeBps, MONAD_ROUTER_ABI } = await import("../src/dex/bushido-router.js");
  assert.equal(monadFeeBps(30, 0n), 30);
  assert.equal(monadFeeBps(30, 50n), 15);
  assert.equal(monadFeeBps(30, 250n), 0); // score is capped at 100
  const MON = { symbol: "MON", address: "0x3bd359C1119dA7Da1D913D1C4D2B7c461115433A", decimals: 18, isNative: true };
  const MUSDC = { symbol: "USDC", address: "0x754704Bc059F8C67012fEd69BC8A327a5aafb603", decimals: 6 };
  assert.equal(routingBlocker("monad", "kyberswap", MON, MUSDC), null);
  assert.equal(routingBlocker("monad", "velora", MON, MUSDC), "source not routed");
  const tx = wrapForRouter({
    chainKey: "monad",
    source: "lifi",
    built: { to: ROUTED_AGGREGATORS.monad.lifi, data: "0x1234", value: 997n },
    tokenIn: MON,
    tokenOut: MUSDC,
    amountIn: 1000n,
    net: 997n,
    minOut: 5n,
    user: USER,
    now: 0,
  });
  assert.equal(tx.to, BUSHIDO_ROUTERS.monad);
  assert.equal(tx.value, 1000n);
  const d = new ethers.Interface(MONAD_ROUTER_ABI).parseTransaction({ data: tx.data, value: tx.value });
  assert.equal(d.name, "executeExternalSwap");
  assert.equal(d.args[0], ROUTED_AGGREGATORS.monad.lifi);
  assert.equal(d.args[1], ethers.ZeroAddress);
  assert.equal(d.args[3], 1000n);
});

test("1inch and 0x route through the router on Base and BNB Chain", () => {
  for (const chain of ["base", "bsc"]) {
    assert.equal(ROUTED_AGGREGATORS[chain].oneinch, "0x111111125421cA6dc452d289314280a0f8842A65");
    assert.equal(ROUTED_AGGREGATORS[chain].zerox, "0x0000000000001fF3684f28c67538d4D072C22734");
    assert.equal(routingBlocker(chain, "oneinch", ETH, USDC), null);
    assert.equal(routingBlocker(chain, "zerox", ETH, USDC), null);
  }
});

test("server fee waiver: only for a Bushido router taker, and the router list matches the app's", async () => {
  const { feeWaived, BUSHIDO_ROUTER_TAKERS } = await import("../server/fee.js");
  const { zeroxParams } = await import("../server/zerox.js");
  for (const a of Object.values(BUSHIDO_ROUTERS)) assert.ok(BUSHIDO_ROUTER_TAKERS.has(a.toLowerCase()));
  assert.equal(BUSHIDO_ROUTER_TAKERS.size, new Set(Object.values(BUSHIDO_ROUTERS).map((a) => a.toLowerCase())).size);
  assert.equal(feeWaived("1", BUSHIDO_ROUTERS.base), true);
  assert.equal(feeWaived(true, BUSHIDO_ROUTERS.monad), true);
  assert.equal(feeWaived("1", USER), false); // a wallet cannot ask for a fee-free quote
  assert.equal(feeWaived(undefined, BUSHIDO_ROUTERS.base), false);
  const q = { chainId: "8453", sellToken: USDC.address, buyToken: ETH.address, sellAmount: "1000000" };
  const env = { FEE_BPS: "25" };
  assert.doesNotMatch(zeroxParams({ ...q, taker: BUSHIDO_ROUTERS.base, noFee: "1" }, env).query, /swapFeeBps/);
  assert.match(zeroxParams({ ...q, taker: USER, noFee: "1" }, env).query, /swapFeeBps=25/);
  assert.match(zeroxParams({ ...q, taker: BUSHIDO_ROUTERS.base }, env).query, /swapFeeBps=25/);
});
