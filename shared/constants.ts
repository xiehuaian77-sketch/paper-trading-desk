/**
 * Thresholds were written against this build. Do not send a floating alias.
 * `jev-latest` and `jev-preview` move when TypeSafe ships a release.
 */
export const PINNED_MODEL = "jev-1.14.0";

export const FLOATING_MODEL_ALIASES = ["jev-latest", "jev-preview"] as const;

/** Local mock only. The judge refuses this value when mode is typesafe. */
export const LOCAL_DESK_SECRET = "local-desk";

export const FEES = {
  feeBps: 5,
  /** A $20 ticket against this minimum loses 4.75% before the price moves. */
  minFee: 0.95,
  gas: 0.05,
} as const;

export const RISK_DEFAULTS = {
  maxPositionNotionalPerMarket: 1_000,
  maxPositionNotionalTotal: 1_000,
  dailyLossLimit: 250,
  /** Spot paper. The cap is enforced in code; a prompt cannot raise it. */
  maxLeverage: 1,
  pinnedModel: PINNED_MODEL,
} as const;

/**
 * Size is a rule. Nothing in here reads a model probability.
 * Gambler: 5% of equity, hard cap $500.
 * House: one $500 quote.
 * Spy: $250 full mirror, $100 partial mirror.
 */
export const SIZE_RULES = {
  gamblerEquityFraction: 0.05,
  gamblerNotionalCap: 500,
  houseQuoteNotional: 500,
  spyFullNotional: 250,
  spyPartialNotional: 100,
} as const;

/** Bars of history for the three return windows. All of them end at the decision bar. */
export const RETURN_WINDOWS = {
  short: 5,
  medium: 20,
  long: 60,
} as const;

export const VOLUME_EXIT = {
  recentMs: 6 * 60 * 60 * 1000,
  dayMs: 24 * 60 * 60 * 1000,
  /** Last 6h volume below this fraction of trailing 24h volume closes the position. */
  paceFraction: 0.2,
  /** Missing volume is retried this many times, then the position closes anyway. */
  dataRetries: 2,
} as const;

/** Approximate token ceiling for the judge state. The desk holds if a state breaks it. */
export const TOKEN_BUDGET = 400;

export const DEFAULT_DECISION_BUDGET_MS = 1_000;
export const DEFAULT_BAR_INTERVAL_MS = 60_000;
export const OUTCOME_HORIZON_BARS = 5;
export const START_EQUITY = 10_000;
