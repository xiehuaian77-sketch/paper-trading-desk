import type { Questions } from "@typesafe-ai/sdk";
import { PINNED_MODEL } from "../shared/constants.js";
import { estimateTokens } from "../state/tokens.js";
import type { ChoiceAnswer, JudgeAnswers, ScoreAnswer } from "../policy/answers.js";
import type { JudgeResult } from "./types.js";

function num(state: Record<string, unknown>, key: string): number | null {
  const value = key.split(".").reduce<unknown>((current, part) => {
    if (!current || typeof current !== "object") return undefined;
    return (current as Record<string, unknown>)[part];
  }, state);
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function flag(state: Record<string, unknown>, key: string): boolean | null {
  const value = state[key];
  return typeof value === "boolean" ? value : null;
}

function distribution(options: string[], winner: string, mass: number): Record<string, number> {
  const others = options.filter((option) => option !== winner);
  const share = others.length === 0 ? 0 : (1 - mass) / others.length;
  const probabilities: Record<string, number> = {};
  for (const option of options) probabilities[option] = option === winner ? mass : share;
  const sum = Object.values(probabilities).reduce((total, value) => total + value, 0);
  probabilities[winner] = (probabilities[winner] ?? mass) + (1 - sum);
  return probabilities;
}

function choice(options: string[], winner: string, mass: number): ChoiceAnswer {
  const safeWinner = options.includes(winner) ? winner : (options.includes("other") ? "other" : options[0] ?? "other");
  return {
    type: "choice",
    choice: safeWinner,
    confidence: 0.41,
    probabilities: distribution(options, safeWinner, mass),
  };
}

function score(strong: boolean): ScoreAnswer {
  const probabilities = strong
    ? { "0": 0.04, "1": 0.08, "2": 0.46, "3": 0.42 }
    : { "0": 0.62, "1": 0.28, "2": 0.08, "3": 0.02 };
  const weighted = Object.entries(probabilities).reduce(
    (total, [level, probability]) => total + Number(level) * probability,
    0,
  );
  return {
    type: "score",
    score: weighted,
    confidence: 0.41,
    legend: {
      "0": "0",
      "1": "1",
      "2": "2",
      "3": "3",
    },
    probabilities,
  };
}

function optionsOf(questions: Questions, id: string): string[] {
  const question = questions[id];
  if (!question || question.type !== "choice") return [];
  return Object.keys(question.criteria);
}

/**
 * Offline stand-in for Jev. Answers are peaked distributions over the real battery,
 * derived from the numeric state. The shape matches a System One response, including
 * the pinned model string. This function does not choose an order.
 */
export function mockJudge(state: Record<string, unknown>, questions: Questions): JudgeResult {
  const answers: JudgeAnswers = {};
  if (questions.regime) answers.regime = gamblerRegime(state, optionsOf(questions, "regime"));
  if (questions.buying_pressure) answers.buying_pressure = { type: "noul", noul: gamblerPressure(state) };
  if (questions.setup) answers.setup = score(gamblerStrong(state));
  if (questions.action) answers.action = gamblerAction(state, optionsOf(questions, "action"));
  if (questions.execution_degraded) {
    answers.execution_degraded = { type: "noul", noul: executionDegraded(state) };
  }
  if (questions.range_state) answers.range_state = houseRange(state, optionsOf(questions, "range_state"));
  if (questions.toxic_flow) answers.toxic_flow = { type: "noul", noul: houseToxic(state) };
  if (questions.quote_environment) answers.quote_environment = score(houseQuotable(state));
  if (questions.volume_flowing) answers.volume_flowing = { type: "noul", noul: houseVolume(state) };
  if (questions.wallet_record) answers.wallet_record = spyRecord(state, optionsOf(questions, "wallet_record"));
  if (questions.move_consistent) answers.move_consistent = { type: "noul", noul: spyConsistent(state) };
  if (questions.mirror) answers.mirror = spyMirror(state, optionsOf(questions, "mirror"));
  if (questions.rug) answers.rug = { type: "noul", noul: spyRug(state) };

  return {
    model: PINNED_MODEL,
    answers,
    usage: {
      input_tokens: estimateTokens({ state, questions }),
      output_tokens: Object.keys(answers).length,
    },
  };
}

function gamblerStrong(state: Record<string, unknown>): boolean {
  return gamblerBias(state) !== "flat";
}

function gamblerBias(state: Record<string, unknown>): "up" | "down" | "flat" {
  const long = num(state, "returns.long");
  const short = num(state, "returns.short");
  const vol = num(state, "realizedVol");
  const imbalance = num(state, "imbalance");
  if (vol != null && vol >= 0.02) return "flat";
  if (long != null && short != null && long > 0.01 && short > 0 && (imbalance ?? 0) > 0) return "up";
  if (long != null && short != null && long < -0.01 && short < 0 && (imbalance ?? 0) < 0) return "down";
  return "flat";
}

function gamblerRegime(state: Record<string, unknown>, options: string[]): ChoiceAnswer {
  const long = num(state, "returns.long");
  const short = num(state, "returns.short");
  const vol = num(state, "realizedVol");
  const bias = gamblerBias(state);
  if (vol != null && vol >= 0.02) return choice(options, "chaotic", 0.7);
  if (bias === "up" || bias === "down") return choice(options, "trending", 0.78);
  if (long != null && short != null && long * short < 0) return choice(options, "mean-reverting", 0.7);
  return choice(options, "other", 0.55);
}

function gamblerPressure(state: Record<string, unknown>): number {
  const bias = gamblerBias(state);
  if (bias === "up") return 0.82;
  if (bias === "down") return 0.18;
  return 0.5;
}

function gamblerAction(state: Record<string, unknown>, options: string[]): ChoiceAnswer {
  const bias = gamblerBias(state);
  if (bias === "up") return choice(options, "long", 0.74);
  if (bias === "down") return choice(options, "short", 0.74);
  return choice(options, "hold", 0.7);
}

function executionDegraded(state: Record<string, unknown>): number {
  const spread = num(state, "spread");
  const mid = num(state, "mid");
  if (spread == null || mid == null || mid <= 0) return 0.5;
  const bps = (spread / mid) * 10_000;
  return Math.max(0, Math.min(1, bps / 80));
}

function houseSide(state: Record<string, unknown>): "inside" | "edge" | "out" {
  const low = num(state, "distToRangeLow");
  const high = num(state, "distToRangeHigh");
  if (low == null || high == null) return "edge";
  if (low < 0 || high < 0) return "out";
  if (low < 0.01 || high < 0.01) return "edge";
  return "inside";
}

function houseRange(state: Record<string, unknown>, options: string[]): ChoiceAnswer {
  const side = houseSide(state);
  if (side === "out") return choice(options, "breaking out", 0.76);
  if (side === "edge") return choice(options, "testing an edge", 0.68);
  return choice(options, "inside", 0.74);
}

function houseToxic(state: Record<string, unknown>): number {
  const imbalance = num(state, "imbalance");
  if (imbalance == null) return 0.5;
  return Math.abs(imbalance) >= 0.75 ? 0.8 : 0.16;
}

function houseVolume(state: Record<string, unknown>): number {
  const recent = num(state, "volume6h");
  const day = num(state, "volume24h");
  if (recent == null || day == null) return 0.4;
  if (day <= 0) return 0.2;
  return recent >= 0.2 * day ? 0.84 : 0.18;
}

function houseQuotable(state: Record<string, unknown>): boolean {
  return houseSide(state) === "inside" && houseToxic(state) < 0.55 && houseVolume(state) >= 0.45;
}

function spySkilled(state: Record<string, unknown>): boolean {
  const winRate = num(state, "winRate");
  const pnl = num(state, "realizedPnl");
  const consistency = num(state, "sizeConsistency");
  const early = num(state, "earlyTokens");
  return (winRate ?? 0) >= 0.58 && (pnl ?? 0) > 0 && (consistency ?? 0) >= 0.6 && (early ?? 0) >= 2;
}

function spyRecord(state: Record<string, unknown>, options: string[]): ChoiceAnswer {
  const winRate = num(state, "winRate");
  const consistency = num(state, "sizeConsistency");
  const hold = num(state, "medianHoldMin");
  const early = num(state, "earlyTokens");
  if (spySkilled(state)) return choice(options, "skilled", 0.76);
  if ((winRate ?? 0) >= 0.58 && (consistency ?? 1) < 0.45) return choice(options, "lucky", 0.66);
  if (hold != null && hold < 2) return choice(options, "bot-like", 0.66);
  if ((early ?? 0) >= 8 && (winRate ?? 0) > 0.8) return choice(options, "insider-like", 0.66);
  return choice(options, "other", 0.5);
}

function spyConsistent(state: Record<string, unknown>): number {
  const move = num(state, "moveNotional");
  const usual = num(state, "medianNotional");
  if (move == null || usual == null || usual <= 0) return 0.5;
  return Math.abs(move - usual) / usual < 0.5 ? 0.82 : 0.22;
}

function spyRug(state: Record<string, unknown>): number {
  const concentration = num(state, "holderConcentration");
  const mint = flag(state, "mintAuthorityOpen");
  const locked = flag(state, "liquidityLocked");
  if ((concentration ?? 0) >= 0.35 || mint === true || locked === false) return 0.86;
  return 0.08;
}

function spyMirror(state: Record<string, unknown>, options: string[]): ChoiceAnswer {
  if (spySkilled(state) && spyConsistent(state) >= 0.68 && spyRug(state) < 0.25) {
    return choice(options, "full", 0.72);
  }
  if (spySkilled(state) && spyRug(state) < 0.25) return choice(options, "partial", 0.6);
  return choice(options, "skip", 0.7);
}
