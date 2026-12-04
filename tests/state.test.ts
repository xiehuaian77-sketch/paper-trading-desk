import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TOKEN_BUDGET } from "../shared/constants.js";
import { gamblerState, houseState, spyState } from "../state/judge-state.js";
import { buildSnapshot, type Bar } from "../state/snapshot.js";
import { estimateTokens } from "../state/tokens.js";
import { summarizeWallet } from "../state/wallet.js";

function bar(ts: number, mid: number, extra: Partial<Bar> = {}): Bar {
  return {
    ts,
    bid: mid - 0.05,
    ask: mid + 0.05,
    bidSize: 8,
    askSize: 2,
    volume: 100,
    funding: 0.0001,
    ...extra,
  };
}

function tape(count: number, start = 100): Bar[] {
  return Array.from({ length: count }, (_, index) => bar(index * 60_000, start + index));
}

const account = { inventory: 2, equity: 9_000, peakEquity: 10_000, fillRate: 0.5 };
const range = { low: 90, high: 130 };

describe("state", () => {
  it("ignores bars from after the decision, even when they sit at the front of the array", () => {
    const history = tape(80);
    const decisionTs = history[60]?.ts ?? 0;
    const future = bar(decisionTs + 60_000, 1_000_000, { bidSize: 1, askSize: 99, volume: 0, funding: 9 });
    const clean = buildSnapshot({
      bars: history,
      decisionTs,
      market: "SIM-USD",
      account,
      range,
      barIntervalMs: 60_000,
      gasPerReplace: 0.05,
    });
    const poisoned = buildSnapshot({
      bars: [future, ...history.slice(61), ...history.slice(0, 61)],
      decisionTs,
      market: "SIM-USD",
      account,
      range,
      barIntervalMs: 60_000,
      gasPerReplace: 0.05,
    });
    assert.deepEqual(poisoned, clean);
    assert.equal(clean.barsUsed, 61);
    assert.ok(clean.mid != null && clean.mid < 1_000);
  });

  it("changes when a bar at or before the decision changes", () => {
    const history = tape(80);
    const decisionTs = history[60]?.ts ?? 0;
    const before = buildSnapshot({
      bars: history,
      decisionTs,
      market: "SIM-USD",
      account,
      range,
      barIntervalMs: 60_000,
      gasPerReplace: 0.05,
    });
    const edited = history.map((item, index) => (index === 60 ? bar(item.ts, 50) : item));
    const after = buildSnapshot({
      bars: edited,
      decisionTs,
      market: "SIM-USD",
      account,
      range,
      barIntervalMs: 60_000,
      gasPerReplace: 0.05,
    });
    assert.notEqual(after.mid, before.mid);
  });

  it("leaves returns null until the window is fully in the past", () => {
    const snap = buildSnapshot({
      bars: tape(4),
      decisionTs: 3 * 60_000,
      market: "SIM-USD",
      account,
      range,
      barIntervalMs: 60_000,
      gasPerReplace: 0.05,
    });
    assert.equal(snap.returns.long, null);
    assert.equal(snap.returns.medium, null);
    assert.equal(snap.returns.short, null);
  });

  it("computes imbalance, drawdown, and inventory from the supplied past", () => {
    const snap = buildSnapshot({
      bars: tape(70),
      decisionTs: 69 * 60_000,
      market: "SIM-USD",
      account,
      range,
      barIntervalMs: 60_000,
      gasPerReplace: 0.05,
    });
    assert.equal(snap.imbalance, 0.6);
    assert.equal(snap.inventory, 2);
    assert.equal(snap.drawdown, 0.1);
    assert.ok(snap.returns.short != null && snap.returns.short > 0);
  });

  it("keeps every judge state under the token budget", () => {
    const snap = buildSnapshot({
      bars: tape(80),
      decisionTs: 79 * 60_000,
      market: "SIM-USD",
      account,
      range,
      barIntervalMs: 60_000,
      gasPerReplace: 0.05,
    });
    const spy = spyState({
      summary: summarizeWallet([
        { pnl: 10, holdMin: 30, notional: 250, early: true },
        { pnl: -2, holdMin: 20, notional: 250, early: false },
      ]),
      moveNotional: 250,
      holderConcentration: 0.12,
      mintAuthorityOpen: false,
      liquidityLocked: true,
    });
    for (const state of [gamblerState(snap), houseState(snap), spy]) {
      assert.ok(estimateTokens(state) < TOKEN_BUDGET, JSON.stringify(state));
    }
  });
});
