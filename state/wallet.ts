import { median, round } from "../shared/math.js";

/** One closed trade already on the tape before the decision. */
export interface PastTrade {
  pnl: number;
  holdMin: number;
  notional: number;
  early: boolean;
}

export interface WalletSummary {
  winRate: number | null;
  realizedPnl: number | null;
  medianHoldMin: number | null;
  sizeConsistency: number | null;
  earlyTokens: number;
  medianNotional: number | null;
  tradeCount: number;
}

/**
 * Wallet facts from trades that already closed.
 * `sizeConsistency` is 1 minus the coefficient of variation of notionals, clamped to [0, 1].
 */
export function summarizeWallet(trades: readonly PastTrade[]): WalletSummary {
  if (trades.length === 0) {
    return {
      winRate: null,
      realizedPnl: null,
      medianHoldMin: null,
      sizeConsistency: null,
      earlyTokens: 0,
      medianNotional: null,
      tradeCount: 0,
    };
  }
  let wins = 0;
  let pnl = 0;
  let early = 0;
  const holds: number[] = [];
  const notionals: number[] = [];
  for (const trade of trades) {
    if (trade.pnl > 0) wins += 1;
    pnl += trade.pnl;
    if (trade.early) early += 1;
    holds.push(trade.holdMin);
    notionals.push(trade.notional);
  }
  const avg = notionals.reduce((sum, n) => sum + n, 0) / notionals.length;
  let variance = 0;
  for (const n of notionals) {
    const d = n - avg;
    variance += d * d;
  }
  variance /= notionals.length;
  const cv = avg > 0 ? Math.sqrt(variance) / avg : 1;
  const consistency = Math.max(0, Math.min(1, 1 - cv));
  return {
    winRate: round(wins / trades.length),
    realizedPnl: round(pnl, 2),
    medianHoldMin: round(median(holds) ?? 0, 2),
    sizeConsistency: round(consistency),
    earlyTokens: early,
    medianNotional: round(median(notionals) ?? 0, 2),
    tradeCount: trades.length,
  };
}
