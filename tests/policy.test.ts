import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decide } from "../policy/decide.js";
import { notionalFromRules } from "../policy/size.js";
import { choice, score, strongLong } from "./support.js";

describe("policy", () => {
  it("sizes from the rule table and ignores confidence", () => {
    const low = decide({
      bot: "gambler",
      position: "flat",
      equity: 10_000,
      price: 100,
      answers: strongLong(0.11),
    });
    const high = decide({
      bot: "gambler",
      position: "flat",
      equity: 10_000,
      price: 100,
      answers: strongLong(0.99),
    });
    assert.equal(low.action, "enter_long");
    assert.equal(high.action, "enter_long");
    assert.equal(low.qty, high.qty);
    assert.equal(low.notional, notionalFromRules("gambler", 10_000));
    assert.equal(high.notional, 500);
  });

  it("does not treat a peaked distribution as permission to enter", () => {
    const answers = strongLong(0.99);
    answers.action = choice("long", { long: 0.1, short: 0.1, hold: 0.7, other: 0.1 }, 0.99);
    const decision = decide({ bot: "gambler", position: "flat", equity: 10_000, price: 100, answers });
    assert.equal(decision.action, "skip");
    assert.equal(decision.qty, 0);
  });

  it("exits a long when the action is hold, even at confidence 0.99", () => {
    const answers = strongLong(0.99);
    answers.action = choice("hold", { long: 0.05, short: 0.05, hold: 0.85, other: 0.05 }, 0.99);
    const decision = decide({ bot: "gambler", position: "long", equity: 10_000, price: 100, answers });
    assert.equal(decision.action, "exit");
    assert.equal(decision.qty, 0);
  });

  it("exits when the setup fades, and does not add size because confidence is high", () => {
    const answers = strongLong(0.99);
    answers.setup = score(0.4, 0.99);
    const faded = decide({ bot: "gambler", position: "long", equity: 10_000, price: 100, answers });
    assert.equal(faded.action, "exit");

    const healthy = decide({
      bot: "gambler",
      position: "long",
      equity: 10_000,
      price: 100,
      answers: strongLong(0.99),
    });
    assert.equal(healthy.action, "hold");
    assert.equal(healthy.qty, 0);
  });
});
