import { FLOATING_MODEL_ALIASES, PINNED_MODEL, RISK_DEFAULTS } from "../shared/constants.js";
import { tradeCost } from "../shared/fees.js";

export interface RiskConfig {
  maxPositionNotionalPerMarket: number;
  maxPositionNotionalTotal: number;
  dailyLossLimit: number;
  maxLeverage: number;
  pinnedModel: string;
}

export const DEFAULT_RISK: RiskConfig = { ...RISK_DEFAULTS };

export interface Portfolio {
  equity: number;
  dayStartEquity: number;
  notionalByMarket: Record<string, number>;
  totalNotional: number;
}

export interface ProposedOrder {
  market: string;
  notional: number;
  /** True when the order reduces absolute exposure. Exits skip the entry-only vetoes. */
  reducesRisk: boolean;
  expectedEdge: number;
  feeEstimate: number;
  gasEstimate: number;
  /** Exact model string from the judge. Null when the order did not come from a model. */
  model: string | null;
  mid: number | null;
  rangeLow: number;
  rangeHigh: number;
  equity: number;
}

export type VetoCode =
  | "max_position_market"
  | "max_position_total"
  | "daily_loss_halt"
  | "leverage_cap"
  | "range_guard"
  | "economics"
  | "model_version"
  | "desk_halted";

export interface Veto {
  code: VetoCode;
  detail: string;
}

export interface VetoEvent extends Veto {
  market: string;
  ts: number;
}

export function isFloatingAlias(model: string): boolean {
  return (FLOATING_MODEL_ALIASES as readonly string[]).includes(model);
}

/**
 * Pure veto. No model path can skip a check: there is no override argument.
 * Risk-reducing orders still refuse a floating or unpinned model when a model is attached,
 * and they still refuse to trade while the version pin is wrong. Economics, size, leverage,
 * and the range guard do not block a close.
 */
export function vetoOrder(order: ProposedOrder, portfolio: Portfolio, config: RiskConfig, halted: boolean): Veto | null {
  const dailyPnl = portfolio.equity - portfolio.dayStartEquity;
  if (halted || dailyPnl <= -config.dailyLossLimit) {
    if (!order.reducesRisk) {
      return {
        code: dailyPnl <= -config.dailyLossLimit ? "daily_loss_halt" : "desk_halted",
        detail: halted
          ? "The desk is halted. New risk is blocked until an operator clears it."
          : `Daily pnl ${dailyPnl.toFixed(2)} breached -${config.dailyLossLimit}.`,
      };
    }
  }

  if (order.model != null) {
    if (order.model !== config.pinnedModel || isFloatingAlias(order.model)) {
      return {
        code: "model_version",
        detail: `Model "${order.model}" does not match the pinned version ${config.pinnedModel}.`,
      };
    }
  } else if (!order.reducesRisk) {
    return {
      code: "model_version",
      detail: "A new risk order arrived without a model version string.",
    };
  }

  if (!order.reducesRisk) {
    if (order.mid == null || order.mid < configRangeLow(order) || order.mid > order.rangeHigh) {
      return {
        code: "range_guard",
        detail: `Mid ${order.mid} is outside [${order.rangeLow}, ${order.rangeHigh}].`,
      };
    }
    const cost = order.feeEstimate + order.gasEstimate;
    if (!(order.expectedEdge >= cost)) {
      return {
        code: "economics",
        detail: `Expected edge ${order.expectedEdge.toFixed(4)} is below fees plus gas ${cost.toFixed(4)}.`,
      };
    }
    const marketNow = portfolio.notionalByMarket[order.market] ?? 0;
    const marketNext = marketNow + order.notional;
    if (marketNext > config.maxPositionNotionalPerMarket) {
      return {
        code: "max_position_market",
        detail: `Market notional ${marketNext.toFixed(2)} exceeds ${config.maxPositionNotionalPerMarket}.`,
      };
    }
    const totalNext = portfolio.totalNotional + order.notional;
    if (totalNext > config.maxPositionNotionalTotal) {
      return {
        code: "max_position_total",
        detail: `Total notional ${totalNext.toFixed(2)} exceeds ${config.maxPositionNotionalTotal}.`,
      };
    }
    const equity = order.equity > 0 ? order.equity : portfolio.equity;
    const leverage = equity > 0 ? totalNext / equity : Number.POSITIVE_INFINITY;
    if (leverage > config.maxLeverage) {
      return {
        code: "leverage_cap",
        detail: `Leverage ${leverage.toFixed(3)} exceeds ${config.maxLeverage}.`,
      };
    }
  }

  return null;
}

function configRangeLow(order: ProposedOrder): number {
  return order.rangeLow;
}

export function estimateOrderCost(notional: number): { fee: number; gas: number } {
  const cost = tradeCost(notional);
  return { fee: cost.fee, gas: cost.gas };
}

export class RiskEngine {
  halted = false;
  haltReason: string | null = null;
  readonly events: VetoEvent[] = [];
  dataRetries = 0;

  constructor(readonly config: RiskConfig = DEFAULT_RISK) {}

  observe(equity: number, dayStartEquity: number, ts: number): void {
    if (this.halted) return;
    if (equity - dayStartEquity <= -this.config.dailyLossLimit) {
      this.halt("daily_loss_limit");
      this.events.push({
        code: "daily_loss_halt",
        detail: `Daily pnl ${(equity - dayStartEquity).toFixed(2)} breached -${this.config.dailyLossLimit}.`,
        market: "*",
        ts,
      });
    }
  }

  check(order: ProposedOrder, portfolio: Portfolio, ts: number): Veto | null {
    const veto = vetoOrder(order, portfolio, this.config, this.halted);
    if (veto) {
      this.events.push({ ...veto, market: order.market, ts });
      if (veto.code === "daily_loss_halt") this.halt("daily_loss_limit");
    }
    return veto;
  }

  halt(reason: string): void {
    this.halted = true;
    this.haltReason = reason;
  }

  /** The pinned id, exported so callers do not reach for an alias. */
  static pinnedModel(): string {
    return PINNED_MODEL;
  }
}
