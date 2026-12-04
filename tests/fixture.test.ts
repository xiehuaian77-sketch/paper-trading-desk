import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { PaperBroker } from "../broker/paper.js";
import { loadBars } from "../market/feed.js";
import { buildSnapshot } from "../state/snapshot.js";

describe("recorded fixture", () => {
  it("loads the checked-in tape and a paper fill stays inside the process", async () => {
    const bars = await loadBars(fileURLToPath(new URL("../market/fixtures/recorded-bars.json", import.meta.url)));
    assert.equal(bars.length, 8);
    const last = bars[7];
    assert.ok(last);
    const snap = buildSnapshot({
      bars,
      decisionTs: last.ts,
      market: "SIM-USD",
      account: { inventory: 0, equity: 10_000, peakEquity: 10_000, fillRate: null },
      range: { low: 90, high: 120 },
      barIntervalMs: 60_000,
      gasPerReplace: 0.05,
    });
    assert.equal(snap.barsUsed, 8);
    const broker = new PaperBroker(10_000);
    broker.mark("SIM-USD", last.bid, last.ask, last.ts);
    const fill = await broker.submit({
      market: "SIM-USD",
      side: "buy",
      qty: 1,
      type: "market",
      reason: "test",
    });
    assert.equal(fill.status, "filled");
    assert.ok(broker.equity() < 10_000);
  });
});
