/**
 * One threshold per action. Each number is set by what being wrong costs,
 * not by a backtest of a handful of bars.
 *
 * Entering spends the ticket, so the bar to enter is high.
 * Exiting late gives the ticket back to the market, so the bar to leave is lower,
 * and a high confidence score is not allowed to delay it.
 * A grid breakout and a rug are the expensive mistakes in those bots,
 * so those thresholds sit lower than a directional entry.
 *
 * Gates read option probabilities and noul values. They do not read `confidence`.
 * Confidence measures how peaked a distribution is, not whether the answer is right.
 */

export const GAMBLER_WEIGHTS = {
  regime: 0.4,
  setup: 0.3,
  pressure: 0.2,
  execution: 0.1,
} as const;

export const GAMBLER_THRESHOLDS = {
  enter: {
    regimeProbability: 0.62,
    actionProbability: 0.58,
    pressureYes: 0.7,
    pressureNo: 0.3,
    degradedMax: 0.45,
    setupMin: 2,
    combinedMin: 0.66,
  },
  exit: {
    setupBelow: 2,
    pressureFlip: 0.45,
    degradedAt: 0.75,
  },
} as const;

export const HOUSE_WEIGHTS = {
  range: 0.35,
  toxicity: 0.3,
  quote: 0.2,
  volume: 0.15,
} as const;

export const HOUSE_THRESHOLDS = {
  quote: {
    insideProbability: 0.5,
    toxicMax: 0.55,
    volumeMin: 0.45,
    setupMin: 2,
    combinedMin: 0.62,
  },
  /** A breakout is the risk on a grid, so this sits well below an entry gate. */
  pauseBreakoutProbability: 0.35,
  pullToxicAt: 0.55,
  killVolumeBelow: 0.3,
} as const;

export const SPY_WEIGHTS = {
  skill: 0.35,
  consistent: 0.25,
  rug: 0.25,
  mirror: 0.15,
} as const;

export const SPY_THRESHOLDS = {
  mirror: {
    skilledProbability: 0.58,
    consistentMin: 0.68,
    /** Rugs are asymmetric. A modest probability is enough to skip. */
    rugMax: 0.25,
    actionProbability: 0.55,
    combinedMin: 0.64,
  },
  exit: {
    rugAt: 0.25,
    consistentBelow: 0.5,
  },
} as const;
