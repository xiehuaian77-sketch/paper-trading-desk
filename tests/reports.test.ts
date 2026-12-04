import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { LogEvent } from "../logs/logger.js";
import { brierScore, calibrationReport, reliabilityBuckets, reliabilitySvg } from "../reports/calibration.js";
import { dailySummary } from "../reports/daily.js";

describe("reports", () => {
  it("computes the Brier score and reliability buckets", () => {
    const rows = [
      { probability: 0.8, outcome: 1 as const },
      { probability: 0.2, outcome: 0 as const },
      { probability: 0.4, outcome: 1 as const },
    ];
    const brier = brierScore(rows);
    assert.ok(brier != null);
    assert.ok(Math.abs(brier - (0.04 + 0.04 + 0.36) / 3) < 1e-12);
    const buckets = reliabilityBuckets(rows);
    const pointTwo = buckets.find((bucket) => bucket.lo === 0.2);
    const pointFour = buckets.find((bucket) => bucket.lo === 0.4);
    const pointEight = buckets.find((bucket) => bucket.lo === 0.8);
    assert.equal(pointTwo?.count, 1);
    assert.equal(pointTwo?.actualRate, 0);
    assert.equal(pointFour?.count, 1);
    assert.equal(pointFour?.actualRate, 1);
    assert.equal(pointEight?.count, 1);
    assert.equal(pointEight?.meanPredicted, 0.8);
    const events: LogEvent[] = rows.map((row) => ({ type: "outcome", ts: 1, ...row, question: "action" }));
    const report = calibrationReport(events);
    assert.equal(report.rows, 3);
    assert.equal(report.byQuestion[0]?.question, "action");
    assert.match(reliabilitySvg(report), /<svg/);
    assert.match(reliabilitySvg(report), /Reliability/);
  });

  it("summarizes decisions, fills, pnl, and every veto", () => {
    const events: LogEvent[] = [
      { type: "session_start", ts: 1, mode: "paper", bot: "gambler" },
      { type: "decision", ts: 2, action: "enter_long" },
      { type: "decision", ts: 3, action: "hold" },
      { type: "fill", ts: 4, qty: 1 },
      { type: "veto", ts: 5, code: "economics", detail: "edge below fees", market: "SIM" },
      { type: "veto", ts: 6, code: "range_guard", detail: "outside", market: "SIM" },
      { type: "session_end", ts: 7, pnlAfterFees: 12.5 },
    ];
    const summary = dailySummary(events);
    assert.equal(summary.decisions, 2);
    assert.equal(summary.trades, 1);
    assert.equal(summary.pnlAfterFees, 12.5);
    assert.equal(summary.vetoes.length, 2);
    assert.deepEqual(
      summary.vetoes.map((veto) => veto.code),
      ["economics", "range_guard"],
    );
  });
});
