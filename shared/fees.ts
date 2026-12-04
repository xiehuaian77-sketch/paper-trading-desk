import { FEES } from "./constants.js";

export interface FeeSchedule {
  feeBps: number;
  minFee: number;
  gas: number;
}

export interface TradeCost {
  fee: number;
  gas: number;
  total: number;
}

/** Minimum fee bites small tickets. A $20 entry against a $0.95 minimum loses 4.75% on entry. */
export function tradeCost(notional: number, fees: FeeSchedule = FEES): TradeCost {
  const proportional = Math.abs(notional) * (fees.feeBps / 10_000);
  const fee = Math.max(fees.minFee, proportional);
  return { fee, gas: fees.gas, total: fee + fees.gas };
}
