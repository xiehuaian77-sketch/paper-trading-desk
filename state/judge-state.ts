import type { Snapshot } from "./snapshot.js";
import type { WalletSummary } from "./wallet.js";

/** Fields the gambler battery is allowed to see. No ids, no prose, no future bars. */
export function gamblerState(snapshot: Snapshot): Record<string, unknown> {
  return {
    mid: snapshot.mid,
    spread: snapshot.spread,
    imbalance: snapshot.imbalance,
    realizedVol: snapshot.realizedVol,
    returns: snapshot.returns,
    inventory: snapshot.inventory,
    drawdown: snapshot.drawdown,
    funding: snapshot.funding,
    distToHigh: snapshot.distToHigh,
    distToLow: snapshot.distToLow,
  };
}

/** Fields the house battery is allowed to see. Reservation price and quote size stay in code. */
export function houseState(snapshot: Snapshot): Record<string, unknown> {
  return {
    mid: snapshot.mid,
    spread: snapshot.spread,
    imbalance: snapshot.imbalance,
    inventory: snapshot.inventory,
    drawdown: snapshot.drawdown,
    distToRangeLow: snapshot.distToRangeLow,
    distToRangeHigh: snapshot.distToRangeHigh,
    fillRate: snapshot.fillRate,
    gasPerReplace: snapshot.gasPerReplace,
    volume6h: snapshot.volume6h,
    volume24h: snapshot.volume24h,
  };
}

export interface SpyFacts {
  summary: WalletSummary;
  moveNotional: number;
  holderConcentration: number | null;
  mintAuthorityOpen: boolean;
  liquidityLocked: boolean;
}

/** Two numbers the rug question can see. Code already dropped honeypots before this runs. */
export function spyState(facts: SpyFacts): Record<string, unknown> {
  return {
    winRate: facts.summary.winRate,
    realizedPnl: facts.summary.realizedPnl,
    medianHoldMin: facts.summary.medianHoldMin,
    sizeConsistency: facts.summary.sizeConsistency,
    earlyTokens: facts.summary.earlyTokens,
    medianNotional: facts.summary.medianNotional,
    moveNotional: facts.moveNotional,
    holderConcentration: facts.holderConcentration,
    mintAuthorityOpen: facts.mintAuthorityOpen,
    liquidityLocked: facts.liquidityLocked,
  };
}
