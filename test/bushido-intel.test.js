// Bushido signal logic (pure functions).
import { test } from "node:test";
import assert from "node:assert/strict";
import { seykotaSignal, listStrategies } from "../server/bushido.js";

const rising = Array.from({ length: 60 }, (_, i) => 3000 + i * 5);
const strong = { gi: 0.9, yu: 0.9 };

test("Seykota: fewer than 30 prices -> WAIT (insufficient history)", () => {
  const s = seykotaSignal(rising.slice(0, 10), strong);
  assert.equal(s.signal, "WAIT");
  assert.match(s.detail, /insufficient/);
});

test("Seykota: neutral virtue scores are gated", () => {
  const s = seykotaSignal(rising, { gi: 0.5, yu: 0.5 });
  assert.equal(s.signal, "WAIT");
  assert.equal(s.gated, true);
});

test("Seykota: steady uptrend with strong virtues -> long", () => {
  const s = seykotaSignal(rising, strong);
  assert.equal(s.signal, "HOLD_LONG");
  assert.ok(s.confidence > 0 && s.confidence <= 0.95);
});

test("strategy list includes seykota", () => {
  assert.ok(listStrategies().some((s) => s.id === "seykota"));
});

test("Seykota: with no virtue scores the gate is not applied, and the signal says so", () => {
  const s = seykotaSignal(rising, null);
  assert.notEqual(s.signal, "WAIT");
  assert.equal(s.gateChecked, false);
  assert.equal(seykotaSignal(rising, strong).gateChecked, true);
});

// ---- Druckenmiller (macro regime) and Ronin (contrarian) ----
import { druckenmillerSignal, roninSignal, dashboardData } from "../server/bushido.js";

const macroStrong = { yu: 0.9, jin: 0.9 };
const roninStrong = { gi: 0.9, rei: 0.9 };

test("strategy list includes druckenmiller and ronin", () => {
  const ids = listStrategies().map((s) => s.id);
  assert.deepEqual(ids, ["seykota", "druckenmiller", "ronin"]);
});

test("Druckenmiller: missing or UNAVAILABLE regime -> WAIT", () => {
  assert.equal(druckenmillerSignal(null, macroStrong).signal, "WAIT");
  assert.match(druckenmillerSignal({ regime: "UNAVAILABLE" }, macroStrong).detail, /unavailable/);
});

test("Druckenmiller: RISK-ON -> LONG, RISK-OFF -> SHORT, NEUTRAL -> WAIT", () => {
  const on = druckenmillerSignal({ regime: "RISK-ON", regimeScore: 5, marketsAvailable: 5 }, macroStrong);
  assert.equal(on.signal, "LONG");
  assert.equal(on.confidence, 0.95);
  const off = druckenmillerSignal({ regime: "RISK-OFF", regimeScore: -3, marketsAvailable: 5 }, macroStrong);
  assert.equal(off.signal, "SHORT");
  assert.ok(off.confidence > 0.5 && off.confidence < 0.95);
  assert.equal(
    druckenmillerSignal({ regime: "NEUTRAL", regimeScore: 1, marketsAvailable: 5 }, macroStrong).signal,
    "WAIT",
  );
});

test("Druckenmiller: weak Yu/Jin is gated; no scores -> gate not checked", () => {
  const m = { regime: "RISK-ON", regimeScore: 4, marketsAvailable: 5 };
  assert.equal(druckenmillerSignal(m, { yu: 0.4, jin: 0.9 }).gated, true);
  const s = druckenmillerSignal(m, null);
  assert.equal(s.signal, "LONG");
  assert.equal(s.gateChecked, false);
});

const flatThen = (tail) => [...Array.from({ length: 30 }, (_, i) => 3000 + (i % 2 ? 3 : -3)), ...tail];

test("Ronin: fewer than 21 prices -> WAIT", () => {
  assert.match(roninSignal(rising.slice(0, 10), roninStrong).detail, /insufficient/);
});

test("Ronin: sharp sell-off -> BUY (fade the fear); sharp rally -> SELL", () => {
  const dump = roninSignal(flatThen([2950, 2900, 2850, 2800]), roninStrong);
  assert.equal(dump.signal, "BUY");
  assert.ok(dump.confidence > 0.4 && dump.confidence <= 0.95);
  assert.equal(roninSignal(flatThen([3050, 3100, 3150, 3200]), roninStrong).signal, "SELL");
});

test("Ronin: quiet market -> WAIT (no stretch); weak Gi/Rei is gated", () => {
  assert.match(roninSignal(flatThen([]), roninStrong).detail, /no stretch/);
  assert.equal(roninSignal(flatThen([2950, 2900, 2850, 2800]), { gi: 0.9, rei: 0.2 }).gated, true);
});

test("dashboardData: all three strategies carry a signal (registry not set -> ungated)", async () => {
  const d = await dashboardData(
    "0x0000000000000000000000000000000000000001",
    { "ETH-USD": rising },
    { regime: "RISK-ON", regimeScore: 4, marketsAvailable: 5 },
  );
  const by = Object.fromEntries(d.strategies.map((s) => [s.id, s]));
  assert.equal(by.seykota.status, "active");
  assert.match(by.druckenmiller.lastSignal, /^LONG — RISK-ON/);
  assert.match(by.ronin.lastSignal, /^SELL — overbought/); // a straight-line rally is stretched
});

// ---- strategySignal: the dispatcher behind POST /api/bushido/signal ----
import { strategySignal, STRATEGY_IDS } from "../server/bushido.js";

test("strategySignal: routes each id to its strategy; unknown id -> null", () => {
  assert.deepEqual(STRATEGY_IDS, ["seykota", "druckenmiller", "ronin"]);
  assert.equal(strategySignal("seykota", { prices: rising }, strong).signal, "HOLD_LONG");
  assert.equal(
    strategySignal("druckenmiller", { market: { regime: "RISK-OFF", regimeScore: -4, marketsAvailable: 5 } }, null)
      .signal,
    "SHORT",
  );
  assert.equal(strategySignal("ronin", { prices: flatThen([2950, 2900, 2850, 2800]) }, null).signal, "BUY");
  assert.equal(strategySignal("druckenmiller", {}, null).signal, "WAIT");
  assert.equal(strategySignal("nope", { prices: rising }, null), null);
});
