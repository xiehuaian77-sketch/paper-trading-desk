import { SIZE_RULES } from "../shared/constants.js";

export type SizeRule = "gambler" | "house" | "spy_full" | "spy_partial";

/**
 * Notional from the rule table and equity. There is no probability argument on purpose:
 * confidence is not allowed to raise size.
 */
export function notionalFromRules(rule: SizeRule, equity: number): number {
  const cappedEquity = Math.max(0, equity);
  switch (rule) {
    case "gambler":
      return Math.min(SIZE_RULES.gamblerNotionalCap, cappedEquity * SIZE_RULES.gamblerEquityFraction);
    case "house":
      return Math.min(SIZE_RULES.houseQuoteNotional, cappedEquity);
    case "spy_full":
      return Math.min(SIZE_RULES.spyFullNotional, cappedEquity);
    case "spy_partial":
      return Math.min(SIZE_RULES.spyPartialNotional, cappedEquity);
    default: {
      const _never: never = rule;
      return _never;
    }
  }
}

export function qtyFromNotional(notional: number, price: number): number {
  if (!(price > 0) || !(notional > 0)) return 0;
  return notional / price;
}
