import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createBroker } from "../broker/index.js";
import { verifyFill } from "../broker/verify.js";
import { RiskEngine, vetoOrder, type Portfolio, type ProposedOrder, type RiskConfig } from "../risk/engine.js";
import { volumeExit } from "../risk/exit.js";
import { tradeCost } from "../shared/fees.js";
import { PINNED_MODEL } from "../shared/constants.js";

function order(over: Partial<ProposedOrder> = {}): ProposedOrder {
  return {
    market: "SIM",
    notional: 500,
    reducesRisk: false,
    expectedEdge: 5,
    feeEstimate: 0.95,
    gasEstimate: 0.05,
    model: PINNED_MODEL,
    mid: 100,
    rangeLow: 80,
    rangeHigh: 120,
    equity: 10_000,
    ...over,
  };
}

function portfolio(over: Partial<Portfolio> = {}): Portfolio {
  return {
    equity: 10_000,
    dayStartEquity: 10_000,
    notionalByMarket: {},
    totalNotional: 0,
    ...over,
  };
}

const loose: RiskConfig = {
  maxPositionNotionalPerMarket: 100_000,
  maxPositionNotionalTotal: 100_000,
  dailyLossLimit: 250,
  maxLeverage: 1,
  pinnedModel: PINNED_MODEL,
};

describe("risk", () => {
  it("allows a rule-sized entry inside the band", () => {
    assert.equal(vetoOrder(order(), portfolio(), loose, false), null);
  });

  it("vetoes per-market size, total size, and leverage", () => {
    const market = vetoOrder(order({ notional: 1_500 }), portfolio(), { ...loose, maxPositionNotionalPerMarket: 1_000 }, false);
    assert.equal(market?.code, "max_position_market");
    const total = vetoOrder(
      order({ notional: 500 }),
      portfolio({ totalNotional: 800, notionalByMarket: { OTHER: 800 } }),
      { ...loose, maxPositionNotionalPerMarket: 5_000, maxPositionNotionalTotal: 1_000 },
      false,
    );
    assert.equal(total?.code, "max_position_total");
    const leverage = vetoOrder(
      order({ notional: 500, equity: 100 }),
      portfolio({ equity: 100, dayStartEquity: 100 }),
      loose,
      false,
    );
    assert.equal(leverage?.code, "leverage_cap");
  });

  it("halts on the daily loss limit and still allows a risk-reducing close", () => {
    const engine = new RiskEngine(loose);
    engine.observe(9_700, 10_000, 1);
    assert.equal(engine.halted, true);
    assert.equal(engine.events[0]?.code, "daily_loss_halt");
    const blocked = engine.check(order(), portfolio({ equity: 9_700, dayStartEquity: 10_000 }), 2);
    assert.equal(blocked?.code, "daily_loss_halt");
    const close = engine.check(
      order({ reducesRisk: true, model: null, notional: 500 }),
      portfolio({ equity: 9_700, dayStartEquity: 10_000 }),
      3,
    );
    assert.equal(close, null);
  });

  it("vetoes range breaks, uneconomic tickets, and a floating model", () => {
    assert.equal(vetoOrder(order({ mid: 70 }), portfolio(), loose, false)?.code, "range_guard");
    assert.equal(vetoOrder(order({ expectedEdge: 0.5 }), portfolio(), loose, false)?.code, "economics");
    assert.equal(vetoOrder(order({ model: "jev-latest" }), portfolio(), loose, false)?.code, "model_version");
    assert.equal(vetoOrder(order({ model: "jev-preview" }), portfolio(), loose, false)?.code, "model_version");
    assert.equal(vetoOrder(order({ model: null }), portfolio(), loose, false)?.code, "model_version");
    assert.equal(vetoOrder(order({ reducesRisk: true, model: "jev-latest" }), portfolio(), loose, false)?.code, "model_version");
  });

  it("has no override a model could set", () => {
    const sneaky = order({ model: "jev-latest" }) as ProposedOrder & { override?: boolean };
    sneaky.override = true;
    assert.equal(vetoOrder(sneaky, portfolio(), loose, false)?.code, "model_version");
  });

  it("closes when 6h volume falls under 20% of the trailing day, and after two data retries", () => {
    assert.equal(volumeExit({ volume6h: 10, volume24h: 100, dataStopped: false, priorDataRetries: 0 }).close, true);
    assert.equal(volumeExit({ volume6h: 25, volume24h: 100, dataStopped: false, priorDataRetries: 0 }).close, false);
    const first = volumeExit({ volume6h: null, volume24h: null, dataStopped: true, priorDataRetries: 0 });
    const second = volumeExit({ volume6h: null, volume24h: null, dataStopped: true, priorDataRetries: first.retries });
    const third = volumeExit({ volume6h: null, volume24h: null, dataStopped: true, priorDataRetries: second.retries });
    assert.equal(first.close, false);
    assert.equal(second.close, false);
    assert.equal(third.close, true);
    assert.equal(third.reason, "data_stopped_after_retries");
  });

  it("prices the minimum fee the way the desk describes", () => {
    const cost = tradeCost(20);
    assert.equal(cost.fee, 0.95);
    assert.ok(Math.abs(cost.fee / 20 - 0.0475) < 1e-12);
  });

  it("refuses to construct a live broker", () => {
    assert.throws(() => createBroker("live"), /paper-only/);
  });

  it("does not treat a zero-qty fill as permission to open a book", () => {
    assert.equal(
      verifyFill({
        status: "filled",
        market: "SIM",
        side: "buy",
        qty: 0,
        price: 100,
        fee: 0.95,
        gas: 0.05,
        orderId: "x",
        ts: 0,
        reason: "enter_long",
      }),
      false,
    );
  });
});
