import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PaperBroker } from "../broker/paper.js";
import type { Broker, OrderRequest, SubmitResult } from "../broker/types.js";
import type { ChoiceAnswer, JudgeAnswers, ScoreAnswer } from "../policy/answers.js";
import { PINNED_MODEL } from "../shared/constants.js";

export function tempDir(): string {
  return mkdtempSync(path.join(tmpdir(), "desk-"));
}

export function countingBroker(): { broker: Broker; calls: { submit: number; flatten: number; cancelAll: number } } {
  const inner = new PaperBroker();
  const calls = { submit: 0, flatten: 0, cancelAll: 0 };
  const broker: Broker = {
    async submit(order: OrderRequest): Promise<SubmitResult> {
      calls.submit += 1;
      return inner.submit(order);
    },
    async flatten(market: string, reason: string): Promise<SubmitResult> {
      calls.flatten += 1;
      return inner.flatten(market, reason);
    },
    async cancelAll(market?: string): Promise<string[]> {
      calls.cancelAll += 1;
      return inner.cancelAll(market);
    },
    mark: (market, bid, ask, ts) => inner.mark(market, bid, ask, ts),
    position: (market) => inner.position(market),
    equity: () => inner.equity(),
    cash: () => inner.cash(),
    grossNotional: () => inner.grossNotional(),
  };
  return { broker, calls };
}

export function choice(
  selected: string,
  probabilities: Record<string, number>,
  confidence = 0.99,
): ChoiceAnswer {
  return { type: "choice", choice: selected, confidence, probabilities };
}

export function score(value: number, confidence = 0.99): ScoreAnswer {
  return {
    type: "score",
    score: value,
    confidence,
    legend: { "0": "0", "1": "1", "2": "2", "3": "3" },
    probabilities: { "0": 0.1, "1": 0.1, "2": 0.4, "3": 0.4 },
  };
}

/** A gambler battery that clears the entry gates when the position is flat. */
export function strongLong(confidence = 0.99): JudgeAnswers {
  return {
    regime: choice("trending", { trending: 0.8, "mean-reverting": 0.08, chaotic: 0.06, other: 0.06 }, confidence),
    buying_pressure: { type: "noul", noul: 0.82 },
    setup: score(2.3, confidence),
    action: choice("long", { long: 0.74, short: 0.1, hold: 0.1, other: 0.06 }, confidence),
    execution_degraded: { type: "noul", noul: 0.1 },
  };
}

export function pinnedModel(): string {
  return PINNED_MODEL;
}
