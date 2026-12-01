// Bushido router: Base and BNB Chain swaps from KyberSwap, LI.FI and Velora run through the owner's router contract
// (BushidoBaseAggregatorRouter, a UUPS proxy, verified on Basescan) instead of going to the aggregator directly.
//
// How a routed swap works:
//  1. Read the router: paused?, is this aggregator approved?, effectiveFeeBps(wallet) (virtue-discounted, 30 bps base).
//  2. Quote the aggregator for the NET amount (amountIn minus the router's fee), with the router as sender and
//     receiver, and with the app's own integrator fee off (the router's fee replaces it; no double fee).
//  3. Send executeSwap(aggregator, tokenIn, tokenOut, amountIn, minOut, user, deadline, calldata) to the router.
//     The wallet approves the ROUTER (never the aggregator). The router takes the fee to its treasury, approves the
//     aggregator for exactly the net amount, calls it, checks minOut against its own balance change, and pays the user.
// If the router is paused, the aggregator is not approved, the output is native ETH, or anything here fails to read,
// the source quotes directly as before.

import { ethers } from 'ethers';
import { CHAINS } from './chains.js';

/** Kill switch: false sends every swap straight to the aggregator again. */
export const BUSHIDO_ROUTING_ENABLED = true;

/**
 * Router proxy per chain. Owner 0xBA39…b111; treasury 0xd001…1745. Same address on both chains: the BNB Chain copy
 * (2026-12-01) reuses the Base CREATE2 salt with byte-identical implementation and registry, verified on BscScan.
 */
export const BUSHIDO_ROUTERS = {
  base: '0x99977791B2634b669967CeDe05D213fe555b3546',
  bsc: '0x99977791B2634b669967CeDe05D213fe555b3546',
};

/** The aggregator contract each routed source must target (checked against the built transaction). */
export const ROUTED_AGGREGATORS = {
  base: {
    kyberswap: '0x6131B5fae19EA4f9D964eAc0408E4408b66337b5', // MetaAggregationRouterV2
    lifi: '0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE', // LI.FI Diamond
    velora: '0x6A000F20005980200259B80c5102003040001068', // Augustus v6.2
  },
  // Same contracts on BNB Chain (code checked on-chain; each approved on the BNB router; Odos switched off there).
  bsc: {
    kyberswap: '0x6131B5fae19EA4f9D964eAc0408E4408b66337b5',
    lifi: '0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE',
    velora: '0x6A000F20005980200259B80c5102003040001068',
  },
};

const NATIVE = ethers.ZeroAddress;
const DEADLINE_SECONDS = 1200;

export const ROUTER_ABI = [
  'function executeSwap(address targetRouter,address tokenIn,address tokenOut,uint256 amountIn,uint256 minAmountOut,address recipient,uint256 deadline,bytes swapCalldata) payable returns (uint256 amountOut)',
  'function effectiveFeeBps(address user) view returns (uint256)',
  'function paused() view returns (bool)',
  'function isRouterApproved(address router) view returns (bool)',
  'function treasury() view returns (address)',
];
const IFACE = new ethers.Interface(ROUTER_ABI);

/** Why this swap can't go through the router (null = it can). Pure. */
export function routingBlocker(chainKey, source, tokenIn, tokenOut) {
  if (!BUSHIDO_ROUTING_ENABLED) return 'routing off';
  if (!BUSHIDO_ROUTERS[chainKey]) return 'no router on this chain';
  if (!ROUTED_AGGREGATORS[chainKey]?.[source]) return 'source not routed';
  if (tokenOut?.isNative) return 'native output not routed';
  if (!tokenIn || !tokenOut) return 'missing token';
  return null;
}

/** The router's fee, computed exactly like the contract: floor(amountIn * feeBps / 10000). Pure. */
export function splitFee(amountIn, feeBps) {
  const fee = (amountIn * BigInt(feeBps)) / 10000n;
  return { fee, net: amountIn - fee };
}

/** Minimum output for the router: the quoted (net) output less slippage. Pure. */
export function minOutFor(amountOut, slippageBps) {
  return (amountOut * BigInt(10000 - slippageBps)) / 10000n;
}

/**
 * Check what the aggregator API built, then wrap it in executeSwap. Pure (no network).
 * Rejects calldata aimed anywhere but the expected aggregator, or carrying the wrong native value: the router
 * forwards exactly the net amount as value for native input and nothing otherwise.
 */
export function wrapForRouter({ chainKey, source, built, tokenIn, tokenOut, amountIn, net, minOut, user, now }) {
  const router = BUSHIDO_ROUTERS[chainKey];
  const aggregator = ROUTED_AGGREGATORS[chainKey]?.[source];
  if (!router || !aggregator) throw new Error('No Bushido route for this source');
  if (!built?.to || ethers.getAddress(built.to) !== ethers.getAddress(aggregator))
    throw new Error(`Bushido route: ${source} built a call to an unexpected contract`);
  const wantValue = tokenIn.isNative ? net : 0n;
  if (BigInt(built.value || 0) !== wantValue)
    throw new Error(`Bushido route: ${source} asked for the wrong ETH amount`);
  if (minOut <= 0n) throw new Error('Bushido route: minimum output is zero');
  const deadline = BigInt(Math.floor((now ?? Date.now()) / 1000) + DEADLINE_SECONDS);
  const data = IFACE.encodeFunctionData('executeSwap', [
    aggregator,
    tokenIn.isNative ? NATIVE : tokenIn.address,
    tokenOut.address,
    amountIn,
    minOut,
    user,
    deadline,
    built.data,
  ]);
  return { to: router, data, value: tokenIn.isNative ? amountIn : 0n, spender: router };
}

/* ---------------- on-chain reads (cached briefly) ---------------- */

async function readProvider(chainKey) {
  const cfg = CHAINS[chainKey];
  for (const rpc of cfg.rpcs) {
    const p = new ethers.JsonRpcProvider(rpc, cfg.chainId, { staticNetwork: true });
    try {
      await Promise.race([p.getBlockNumber(), new Promise((_, r) => setTimeout(() => r(new Error('t/o')), 6000))]);
      return p;
    } catch {
      p.destroy();
    }
  }
  throw new Error('No RPC for ' + cfg.label);
}

const cache = new Map(); // key -> { at, value }
const TTL_MS = 60_000;

/** Router state for this wallet and aggregator: { ok, feeBps, reason }. Never throws. */
export async function routerState(chainKey, source, wallet) {
  const router = BUSHIDO_ROUTERS[chainKey];
  const aggregator = ROUTED_AGGREGATORS[chainKey]?.[source];
  const key = `${chainKey}:${source}:${(wallet || '').toLowerCase()}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  let value;
  try {
    const c = new ethers.Contract(router, ROUTER_ABI, await readProvider(chainKey));
    const who = wallet && ethers.isAddress(wallet) ? wallet : NATIVE;
    const [paused, approved, feeBps] = await Promise.all([
      c.paused(),
      c.isRouterApproved(aggregator),
      c.effectiveFeeBps(who),
    ]);
    if (paused) value = { ok: false, reason: 'router paused' };
    else if (!approved) value = { ok: false, reason: 'aggregator not approved on router' };
    else value = { ok: true, feeBps: Number(feeBps) };
  } catch (e) {
    value = { ok: false, reason: 'router unreadable' };
  }
  cache.set(key, { at: Date.now(), value });
  return value;
}

/* ---------------- adapter wrapper ---------------- */

/**
 * Wrap a source adapter so eligible Base swaps go through the router. The inner adapter takes an extra `opts`
 * argument: { taker } (the address the aggregator should treat as sender and receiver) and { noFee } (skip the
 * app's integrator fee).
 */
export function withBushido(source, inner, { state = routerState, now } = {}) {
  return {
    ...inner,
    async quote(chainKey, tokenIn, tokenOut, amountInWei, wallet, slippageBps) {
      // No wallet yet: quote directly (nothing can be sent, and the virtue fee depends on the wallet).
      if (!wallet || routingBlocker(chainKey, source, tokenIn, tokenOut))
        return inner.quote(chainKey, tokenIn, tokenOut, amountInWei, wallet, slippageBps);
      const st = await state(chainKey, source, wallet);
      if (!st.ok) return inner.quote(chainKey, tokenIn, tokenOut, amountInWei, wallet, slippageBps);
      const { fee, net } = splitFee(amountInWei, st.feeBps);
      if (net <= 0n) return null;
      const router = BUSHIDO_ROUTERS[chainKey];
      const q = await inner.quote(chainKey, tokenIn, tokenOut, net, router, slippageBps, {
        taker: router,
        noFee: true,
      });
      if (!q) return null;
      return { ...q, bushido: { router, feeBps: st.feeBps, fee, net } };
    },
    async buildTx(q, wallet, slippageBps, signer) {
      if (!q.bushido) return inner.buildTx(q, wallet, slippageBps, signer);
      const { router, net } = q.bushido;
      const built = await inner.buildTx(q, router, slippageBps, signer, { taker: router, noFee: true });
      return wrapForRouter({
        chainKey: q.chainKey,
        source,
        built,
        tokenIn: q.tokenIn,
        tokenOut: q.tokenOut,
        amountIn: q.amountInWei,
        net,
        minOut: minOutFor(q.amountOut, slippageBps),
        user: wallet,
        now: now?.(),
      });
    },
  };
}
