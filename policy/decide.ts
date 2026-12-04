import type { BotKind } from "../questions/index.js";
import { asChoice, asNoul, asScore, probability, type JudgeAnswers } from "./answers.js";
import { qtyFromNotional, type SizeRule, notionalFromRules } from "./size.js";
import {
  GAMBLER_THRESHOLDS,
  GAMBLER_WEIGHTS,
  HOUSE_THRESHOLDS,
  HOUSE_WEIGHTS,
  SPY_THRESHOLDS,
  SPY_WEIGHTS,
} from "./thresholds.js";

export type PositionSide = "flat" | "long" | "short" | "working";

export type DeskAction =
  | "enter_long"
  | "enter_short"
  | "exit"
  | "hold"
  | "quote"
  | "pull_quotes"
  | "pause"
  | "kill"
  | "mirror_full"
  | "mirror_partial"
  | "skip";

export interface Decision {
  bot: BotKind;
  action: DeskAction;
  /** Zero unless a rule opened a new ticket. Exits use the open quantity, not this field. */
  qty: number;
  notional: number;
  reasons: string[];
  combined: number | null;
  /** Probability written to the calibration log. Never an input to size. */
  probability: number | null;
  question: string | null;
}

export interface DecideInput {
  bot: BotKind;
  position: PositionSide;
  equity: number;
  price: number;
  answers: JudgeAnswers;
}

function sized(rule: SizeRule, equity: number, price: number): { qty: number; notional: number } {
  const notional = notionalFromRules(rule, equity);
  return { notional, qty: qtyFromNotional(notional, price) };
}

function decision(
  bot: BotKind,
  action: DeskAction,
  reasons: string[],
  extra: Partial<Pick<Decision, "qty" | "notional" | "combined" | "probability" | "question">> = {},
): Decision {
  return {
    bot,
    action,
    qty: extra.qty ?? 0,
    notional: extra.notional ?? 0,
    reasons,
    combined: extra.combined ?? null,
    probability: extra.probability ?? null,
    question: extra.question ?? null,
  };
}

export function decide(input: DecideInput): Decision {
  switch (input.bot) {
    case "gambler":
      return decideGambler(input);
    case "house":
      return decideHouse(input);
    case "spy":
      return decideSpy(input);
    default: {
      const _never: never = input.bot;
      return _never;
    }
  }
}

function decideGambler(input: DecideInput): Decision {
  const regime = asChoice(input.answers, "regime");
  const action = asChoice(input.answers, "action");
  const pressure = asNoul(input.answers, "buying_pressure");
  const degraded = asNoul(input.answers, "execution_degraded");
  const setup = asScore(input.answers, "setup");
  if (!regime || !action || pressure == null || degraded == null || setup == null) {
    return decision("gambler", input.position === "flat" ? "skip" : "hold", ["missing_answer"]);
  }

  const regimeP = probability(regime, regime.choice) ?? 0;
  const actionP = probability(action, action.choice) ?? 0;
  const setupNorm = Math.max(0, Math.min(1, setup / 3));
  const pressureTerm =
    action.choice === "short" ? 1 - pressure : pressure;
  const combined =
    regimeP * GAMBLER_WEIGHTS.regime +
    setupNorm * GAMBLER_WEIGHTS.setup +
    pressureTerm * GAMBLER_WEIGHTS.pressure +
    (1 - degraded) * GAMBLER_WEIGHTS.execution;

  if (input.position === "long" || input.position === "short") {
    const reasons: string[] = [];
    if (action.choice === "hold" || action.choice === "other") reasons.push("action_flat");
    if (input.position === "long" && (action.choice === "short" || action.choice === "other")) {
      reasons.push("action_against");
    }
    if (input.position === "short" && (action.choice === "long" || action.choice === "other")) {
      reasons.push("action_against");
    }
    if (regime.choice !== "trending") reasons.push("regime_left");
    if (setup < GAMBLER_THRESHOLDS.exit.setupBelow) reasons.push("setup_faded");
    if (input.position === "long" && pressure < GAMBLER_THRESHOLDS.exit.pressureFlip) {
      reasons.push("pressure_flipped");
    }
    if (input.position === "short" && pressure > 1 - GAMBLER_THRESHOLDS.exit.pressureFlip) {
      reasons.push("pressure_flipped");
    }
    if (degraded >= GAMBLER_THRESHOLDS.exit.degradedAt) reasons.push("execution_degraded");
    if (reasons.length > 0) {
      return decision("gambler", "exit", reasons, {
        combined,
        probability: actionP,
        question: "action",
      });
    }
    return decision("gambler", "hold", ["keep"], {
      combined,
      probability: actionP,
      question: "action",
    });
  }

  const gates = GAMBLER_THRESHOLDS.enter;
  const longOk =
    regime.choice === "trending" &&
    regimeP >= gates.regimeProbability &&
    action.choice === "long" &&
    actionP >= gates.actionProbability &&
    pressure >= gates.pressureYes &&
    degraded <= gates.degradedMax &&
    setup >= gates.setupMin &&
    combined >= gates.combinedMin;
  const shortOk =
    regime.choice === "trending" &&
    regimeP >= gates.regimeProbability &&
    action.choice === "short" &&
    actionP >= gates.actionProbability &&
    pressure <= gates.pressureNo &&
    degraded <= gates.degradedMax &&
    setup >= gates.setupMin &&
    combined >= gates.combinedMin;

  if (longOk || shortOk) {
    const ticket = sized("gambler", input.equity, input.price);
    return decision("gambler", longOk ? "enter_long" : "enter_short", ["gates_passed"], {
      ...ticket,
      combined,
      probability: actionP,
      question: "action",
    });
  }
  return decision("gambler", "skip", ["gates_failed"], {
    combined,
    probability: actionP,
    question: "action",
  });
}

function decideHouse(input: DecideInput): Decision {
  const range = asChoice(input.answers, "range_state");
  const toxic = asNoul(input.answers, "toxic_flow");
  const setup = asScore(input.answers, "quote_environment");
  const volume = asNoul(input.answers, "volume_flowing");
  if (!range || toxic == null || setup == null || volume == null) {
    return decision("house", input.position === "flat" ? "skip" : "hold", ["missing_answer"]);
  }
  const insideP = probability(range, "inside") ?? 0;
  const breakoutP = probability(range, "breaking out") ?? 0;
  const setupNorm = Math.max(0, Math.min(1, setup / 3));
  const combined =
    insideP * HOUSE_WEIGHTS.range +
    (1 - toxic) * HOUSE_WEIGHTS.toxicity +
    setupNorm * HOUSE_WEIGHTS.quote +
    volume * HOUSE_WEIGHTS.volume;

  if (volume < HOUSE_THRESHOLDS.killVolumeBelow) {
    return decision("house", "kill", ["volume_died"], {
      combined,
      probability: volume,
      question: "volume_flowing",
    });
  }
  if (range.choice === "breaking out" || breakoutP >= HOUSE_THRESHOLDS.pauseBreakoutProbability) {
    return decision("house", input.position === "flat" ? "pause" : "exit", ["breaking_out"], {
      combined,
      probability: breakoutP,
      question: "range_state",
    });
  }
  if (toxic >= HOUSE_THRESHOLDS.pullToxicAt) {
    return decision("house", input.position === "flat" ? "skip" : "pull_quotes", ["toxic_flow"], {
      combined,
      probability: toxic,
      question: "toxic_flow",
    });
  }

  const quote = HOUSE_THRESHOLDS.quote;
  const quoteOk =
    input.position === "flat" &&
    range.choice === "inside" &&
    insideP >= quote.insideProbability &&
    toxic < quote.toxicMax &&
    volume >= quote.volumeMin &&
    setup >= quote.setupMin &&
    combined >= quote.combinedMin;
  if (quoteOk) {
    const ticket = sized("house", input.equity, input.price);
    return decision("house", "quote", ["gates_passed"], {
      ...ticket,
      combined,
      probability: insideP,
      question: "range_state",
    });
  }
  if (input.position !== "flat") {
    return decision("house", "hold", ["keep"], {
      combined,
      probability: insideP,
      question: "range_state",
    });
  }
  return decision("house", "skip", ["gates_failed"], {
    combined,
    probability: insideP,
    question: "range_state",
  });
}

function decideSpy(input: DecideInput): Decision {
  const record = asChoice(input.answers, "wallet_record");
  const consistent = asNoul(input.answers, "move_consistent");
  const mirror = asChoice(input.answers, "mirror");
  const rug = asNoul(input.answers, "rug");
  if (!record || consistent == null || !mirror || rug == null) {
    return decision("spy", input.position === "flat" ? "skip" : "hold", ["missing_answer"]);
  }
  const skilledP = probability(record, "skilled") ?? 0;
  const mirrorP = probability(mirror, mirror.choice) ?? 0;
  const combined =
    skilledP * SPY_WEIGHTS.skill +
    consistent * SPY_WEIGHTS.consistent +
    (1 - rug) * SPY_WEIGHTS.rug +
    mirrorP * SPY_WEIGHTS.mirror;

  if (input.position === "long" || input.position === "short" || input.position === "working") {
    const reasons: string[] = [];
    if (rug >= SPY_THRESHOLDS.exit.rugAt) reasons.push("rug");
    if (mirror.choice === "skip" || mirror.choice === "other") reasons.push("mirror_skip");
    if (record.choice !== "skilled") reasons.push("not_skilled");
    if (consistent < SPY_THRESHOLDS.exit.consistentBelow) reasons.push("inconsistent");
    if (reasons.length > 0) {
      return decision("spy", "exit", reasons, {
        combined,
        probability: rug,
        question: "rug",
      });
    }
    return decision("spy", "hold", ["keep"], { combined, probability: rug, question: "rug" });
  }

  const gates = SPY_THRESHOLDS.mirror;
  const common =
    rug < gates.rugMax &&
    record.choice === "skilled" &&
    skilledP >= gates.skilledProbability &&
    consistent >= gates.consistentMin &&
    mirrorP >= gates.actionProbability &&
    combined >= gates.combinedMin;
  if (common && mirror.choice === "full") {
    const ticket = sized("spy_full", input.equity, input.price);
    return decision("spy", "mirror_full", ["gates_passed"], {
      ...ticket,
      combined,
      probability: skilledP,
      question: "wallet_record",
    });
  }
  if (common && mirror.choice === "partial") {
    const ticket = sized("spy_partial", input.equity, input.price);
    return decision("spy", "mirror_partial", ["gates_passed"], {
      ...ticket,
      combined,
      probability: skilledP,
      question: "wallet_record",
    });
  }
  const reason = rug >= gates.rugMax ? "rug" : record.choice !== "skilled" ? "not_skilled" : "gates_failed";
  return decision("spy", "skip", [reason], {
    combined,
    probability: rug,
    question: "rug",
  });
}
