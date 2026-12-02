// Bushido trading dashboard backend.
// Serves 7-virtue scores (5 on-chain + 2 derived) and three strategy signals:
// Seykota (EMA trend), Druckenmiller (macro regime) and Ronin (contrarian mean reversion).
// On-chain source: BushidoVirtueRegistry (Base) — traderVirtues mapping.
// The contract tracks 5 virtues (gi, yu, jin, rei, makoto); meiyo (honor) and
// chugi (loyalty) are derived from trade history patterns.
//
// Virtue -> trading principle mapping (dashboard):
//   gi     Righteousness  Signal Integrity      (execution fidelity)
//   yu     Courage        Risk Discipline       (position conviction)
//   jin    Benevolence    Liquidity Respect     (liquidity depth)
//   rei    Respect        Fee Awareness         (slippage control)
//   makoto Honesty        Transparency          (chain clarity)
//   meiyo  Honor          Performance Integrity (derived: win rate consistency)
//   chugi  Loyalty        Framework Consistency (derived: strategy adherence)

import { ethers } from "ethers";

const REGISTRY_ABI = [
  "function traderVirtues(address) view returns (uint8 gi, uint8 yu, uint8 jin, uint8 rei, uint8 makoto)",
  "function getTraderStats(address) view returns (uint256 totalTrades, uint256 honor, uint8 dominantVirtue)",
  "function virtueController() view returns (address)",
];

// Registry address — set once deployed. Null = use local computed fallback.
const REGISTRY_ADDRESS = process.env.BUSHIDO_REGISTRY || null;
const BASE_RPC = process.env.BASE_RPC || "https://mainnet.base.org";

const VIRTUE_META = [
  { id: "gi", name: "Gi", meaning: "Righteousness", principle: "Signal Integrity", onChain: true },
  { id: "yu", name: "Yu", meaning: "Courage", principle: "Risk Discipline", onChain: true },
  { id: "jin", name: "Jin", meaning: "Benevolence", principle: "Liquidity Respect", onChain: true },
  { id: "rei", name: "Rei", meaning: "Respect", principle: "Fee Awareness", onChain: true },
  { id: "makoto", name: "Makoto", meaning: "Honesty", principle: "Transparency", onChain: true },
  { id: "meiyo", name: "Meiyo", meaning: "Honor", principle: "Performance Integrity", onChain: false },
  { id: "chugi", name: "Chugi", meaning: "Loyalty", principle: "Framework Consistency", onChain: false },
];

/**
 * Get 7-virtue scores for a trader (0-1 scale for dashboard).
 * When the registry is not set or cannot be read, every score is null (source "unavailable"):
 * the app shows "not available" rather than an invented number.
 */
export async function getVirtueScores(trader) {
  const scores = {};
  if (REGISTRY_ADDRESS && ethers.isAddress(trader)) {
    try {
      const provider = new ethers.JsonRpcProvider(BASE_RPC, undefined, { staticNetwork: true });
      const reg = new ethers.Contract(REGISTRY_ADDRESS, REGISTRY_ABI, provider);
      const v = await reg.traderVirtues(trader);
      // On-chain: 0-10 scale -> 0-1
      scores.gi = Number(v.gi) / 10;
      scores.yu = Number(v.yu) / 10;
      scores.jin = Number(v.jin) / 10;
      scores.rei = Number(v.rei) / 10;
      scores.makoto = Number(v.makoto) / 10;
      // Derived: meiyo from honor tier, chugi from trade consistency
      try {
        const stats = await reg.getTraderStats(trader);
        const honor = Number(stats.honor); // 0-100
        scores.meiyo = Math.min(1, honor / 100);
        // chugi: loyalty = consistency; proxy via trade count stability
        const trades = Number(stats.totalTrades);
        scores.chugi = trades > 0 ? Math.min(1, 0.5 + trades / 100) : 0.5;
      } catch {
        scores.meiyo = 0.5;
        scores.chugi = 0.5;
      }
      provider.destroy?.();
      return { scores, source: "on-chain", registry: REGISTRY_ADDRESS };
    } catch (e) {
      // fall through to neutral
    }
  }
  for (const m of VIRTUE_META) scores[m.id] = null;
  return { scores, source: "unavailable", registry: null };
}

export function virtueMeta() {
  return VIRTUE_META;
}

/* ---------------- Seykota trend strategy ---------------- */
// Ed Seykota: trend following via EMA crosses. Signal = fast EMA crosses slow EMA.
// Virtue gating: signals only fire when gi (signal integrity) and yu (risk discipline)
// are above thresholds — no signal without virtue alignment.

const STRATEGIES = [
  {
    id: "seykota",
    name: "Seykota",
    theme: "Ed Seykota — The Trend Follower",
    description: "EMA-cross trend following. Rides sustained moves, cuts losers fast.",
    virtueGate: { gi: 0.6, yu: 0.5 },
    params: { fastEma: 12, slowEma: 26 },
  },
  {
    id: "druckenmiller",
    name: "Druckenmiller",
    theme: "Stanley Druckenmiller — The Macro Tide",
    description:
      "Trades the liquidity regime, not the chart. Five Base markets vote vs their 26-day EMA; bet only when the tide is clear.",
    virtueGate: { yu: 0.6, jin: 0.5 },
    params: { regimeMarkets: 5, riskOnAt: 3, riskOffAt: -3 },
  },
  {
    id: "ronin",
    name: "Ronin",
    theme: "The Ronin — The Lone Contrarian",
    description: "Masterless mean reversion. Fades stretched moves when RSI and the 20-period band agree.",
    virtueGate: { gi: 0.6, rei: 0.5 },
    params: { rsiPeriod: 14, meanPeriod: 20, rsiLow: 30, rsiHigh: 70, zStretch: 1.5 },
  },
];

/**
 * Generic virtue gate. Applied only when every gated score is known; otherwise the signal
 * runs as computed and is marked gateChecked: false (no invented score decides it).
 */
function checkGate(virtueScores, gate) {
  const ids = Object.keys(gate);
  const vals = ids.map((id) => virtueScores?.[id] ?? null);
  const gateChecked = vals.every((v) => v != null);
  if (gateChecked && ids.some((id, i) => vals[i] < gate[id])) {
    const shown = ids.map((id, i) => `${id}=${vals[i].toFixed(2)}`).join(", ");
    return {
      blocked: { signal: "WAIT", confidence: 0, detail: `virtue gate blocked (${shown})`, gated: true },
      gateChecked,
    };
  }
  return { blocked: null, gateChecked };
}

export function listStrategies() {
  return STRATEGIES.map((s) => ({ ...s }));
}

function ema(values, period) {
  const k = 2 / (period + 1);
  let out = values[0];
  for (let i = 1; i < values.length; i++) out = values[i] * k + out * (1 - k);
  return out;
}

/**
 * Generate a Seykota signal from price history.
 * prices: array of numbers (oldest -> newest). Returns { signal, confidence, detail }.
 */
export function seykotaSignal(prices, virtueScores) {
  if (!Array.isArray(prices) || prices.length < 30) {
    return { signal: "WAIT", confidence: 0, detail: "insufficient price history" };
  }
  const fast = ema(prices, 12);
  const slow = ema(prices, 26);
  const prevFast = ema(prices.slice(0, -1), 12);
  const prevSlow = ema(prices.slice(0, -1), 26);

  const crossedUp = prevFast <= prevSlow && fast > slow;
  const crossedDown = prevFast >= prevSlow && fast < slow;
  const trendUp = fast > slow;

  // Virtue gate. Applied only when both scores are known; with no scores the signal is
  // shown as computed and marked `gateChecked: false` (no invented score decides it).
  const gi = virtueScores?.gi ?? null;
  const yu = virtueScores?.yu ?? null;
  const gateChecked = gi != null && yu != null;
  if (gateChecked && (gi < 0.6 || yu < 0.5)) {
    return {
      signal: "WAIT",
      confidence: 0,
      detail: `virtue gate blocked (gi=${gi.toFixed(2)}, yu=${yu.toFixed(2)})`,
      gated: true,
    };
  }

  const separation = Math.abs(fast - slow) / slow; // trend strength
  const confidence = Math.min(0.95, 0.5 + separation * 10);

  if (crossedUp) return { signal: "BUY", confidence, detail: "EMA12 crossed above EMA26", trend: "up", gateChecked };
  if (crossedDown)
    return { signal: "SELL", confidence, detail: "EMA12 crossed below EMA26", trend: "down", gateChecked };
  return {
    signal: trendUp ? "HOLD_LONG" : "HOLD_SHORT",
    confidence: confidence * 0.7,
    detail: trendUp ? "uptrend intact" : "downtrend intact",
    trend: trendUp ? "up" : "down",
    gateChecked,
  };
}

/* ---------------- Druckenmiller macro strategy ---------------- */
// Stanley Druckenmiller: liquidity moves markets; size up only when the picture is clear.
// Input is the market regime from server/macro.js (getMarket): five Base markets each vote +1/-1
// vs their 26-day EMA; sum >= +3 RISK-ON, <= -3 RISK-OFF. NEUTRAL = no fat pitch, stay out.

/**
 * market: { regime, regimeScore, marketsAvailable } (from getMarket). Returns { signal, confidence, detail }.
 */
export function druckenmillerSignal(market, virtueScores) {
  if (!market || !market.regime || market.regime === "UNAVAILABLE") {
    return { signal: "WAIT", confidence: 0, detail: "macro regime unavailable" };
  }
  const { blocked, gateChecked } = checkGate(virtueScores, { yu: 0.6, jin: 0.5 });
  if (blocked) return blocked;
  const score = Number(market.regimeScore) || 0;
  const n = Number(market.marketsAvailable) || 5;
  const votes = `${score > 0 ? "+" : ""}${score} of ${n} markets`;
  // Conviction scales with how lopsided the vote is: 3/5 -> 0.77, 5/5 -> 0.95.
  const confidence = Math.min(0.95, 0.5 + 0.45 * (Math.abs(score) / n));
  if (market.regime === "RISK-ON") {
    return { signal: "LONG", confidence, detail: `RISK-ON — liquidity tide in (${votes})`, gateChecked };
  }
  if (market.regime === "RISK-OFF") {
    return { signal: "SHORT", confidence, detail: `RISK-OFF — tide out, preserve capital (${votes})`, gateChecked };
  }
  return { signal: "WAIT", confidence: 0, detail: `NEUTRAL — no fat pitch (${votes})`, gateChecked };
}

/* ---------------- Ronin contrarian strategy ---------------- */
// The ronin serves no master and does not follow the crowd: fade stretched moves.
// BUY when RSI(14) <= 30 and price is >= 1.5 sd below its 20-period mean; SELL on the mirror image.

function rsi(values, period) {
  let gain = 0;
  let loss = 0;
  for (let i = values.length - period; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    if (d > 0) gain += d;
    else loss -= d;
  }
  if (loss === 0) return gain === 0 ? 50 : 100;
  return 100 - 100 / (1 + gain / loss);
}

/**
 * prices: array of numbers (oldest -> newest). Returns { signal, confidence, detail }.
 */
export function roninSignal(prices, virtueScores) {
  if (!Array.isArray(prices) || prices.length < 21) {
    return { signal: "WAIT", confidence: 0, detail: "insufficient price history" };
  }
  const { blocked, gateChecked } = checkGate(virtueScores, { gi: 0.6, rei: 0.5 });
  if (blocked) return blocked;
  const window = prices.slice(-20);
  const mean = window.reduce((a, v) => a + v, 0) / window.length;
  const sd = Math.sqrt(window.reduce((a, v) => a + (v - mean) ** 2, 0) / window.length);
  const last = prices[prices.length - 1];
  const z = sd > 0 ? (last - mean) / sd : 0;
  const r = rsi(prices, 14);
  const stats = `RSI ${r.toFixed(0)}, ${Math.abs(z).toFixed(1)}σ ${z < 0 ? "below" : "above"} 20-mean`;
  const confidence = Math.min(0.95, 0.4 + 0.15 * Math.abs(z));
  if (r <= 30 && z <= -1.5)
    return { signal: "BUY", confidence, detail: `oversold — fade the fear (${stats})`, gateChecked };
  if (r >= 70 && z >= 1.5)
    return { signal: "SELL", confidence, detail: `overbought — fade the greed (${stats})`, gateChecked };
  return { signal: "WAIT", confidence: 0, detail: `no stretch to fade (${stats})`, gateChecked };
}

/** Strategy ids served by strategySignal (and POST /api/bushido/signal). */
export const STRATEGY_IDS = STRATEGIES.map((s) => s.id);

/**
 * One strategy's signal. inputs: { prices?: number[], market?: regime from getMarket() }.
 * Seykota and Ronin read prices; Druckenmiller reads the market regime. Unknown id -> null.
 */
export function strategySignal(id, { prices = [], market = null } = {}, virtueScores = null) {
  if (id === "seykota") return seykotaSignal(prices, virtueScores);
  if (id === "druckenmiller") return druckenmillerSignal(market, virtueScores);
  if (id === "ronin") return roninSignal(prices, virtueScores);
  return null;
}

/**
 * Full dashboard payload: virtues + strategies with live signals.
 * priceFeeds: { [symbol]: number[] } — price history per pair.
 * market: the macro regime from server/macro.js getMarket() (Druckenmiller), or null.
 */
export async function dashboardData(trader, priceFeeds = {}, market = null) {
  const { scores, source } = await getVirtueScores(trader);
  const strategies = listStrategies().map((s) => {
    // Use first available feed for signal; default WAIT
    const feed = Object.values(priceFeeds)[0];
    const sig = strategySignal(s.id, { prices: feed || [], market }, scores);
    return {
      ...s,
      status: sig.gated ? "gated" : sig.signal === "WAIT" ? "waiting" : "active",
      lastSignal: sig.signal === "WAIT" ? sig.detail || "Waiting for setup" : `${sig.signal} — ${sig.detail}`,
      confidence: sig.confidence,
    };
  });
  return { virtues: VIRTUE_META.map((m) => ({ ...m, score: scores[m.id] ?? null })), strategies, source };
}
