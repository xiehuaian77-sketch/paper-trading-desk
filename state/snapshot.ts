import { RETURN_WINDOWS, VOLUME_EXIT } from "../shared/constants.js";
import { logReturns, round, sampleStdev, simpleReturn } from "../shared/math.js";

/** One observed book. `ts` is when the observation was known, not when we decided. */
export interface Bar {
  ts: number;
  bid: number;
  ask: number;
  bidSize: number;
  askSize: number;
  volume: number;
  funding: number | null;
}

/** Account facts already true at the decision. The snapshot never marks a future fill. */
export interface AccountView {
  inventory: number;
  equity: number;
  peakEquity: number;
  fillRate: number | null;
}

export interface RangeBand {
  low: number;
  high: number;
}

export interface Snapshot {
  asOf: number;
  market: string;
  mid: number | null;
  spread: number | null;
  spreadBps: number | null;
  imbalance: number | null;
  realizedVol: number | null;
  returns: {
    short: number | null;
    medium: number | null;
    long: number | null;
  };
  inventory: number;
  drawdown: number | null;
  funding: number | null;
  distToHigh: number | null;
  distToLow: number | null;
  distToRangeLow: number | null;
  distToRangeHigh: number | null;
  fillRate: number | null;
  gasPerReplace: number;
  volume6h: number | null;
  volume24h: number | null;
  /** True when the latest usable bar is older than two intervals, or volume is missing. */
  dataStopped: boolean;
  barsUsed: number;
}

export interface BuildSnapshotInput {
  bars: readonly Bar[];
  /** Only bars with `ts <= decisionTs` are visible. Later bars are lookahead and are dropped. */
  decisionTs: number;
  market: string;
  account: AccountView;
  range: RangeBand;
  barIntervalMs: number;
  gasPerReplace: number;
}

function priceReturn(mids: number[], window: number): number | null {
  if (mids.length <= window) return null;
  const then = mids[mids.length - 1 - window];
  const now = mids[mids.length - 1];
  return simpleReturn(then ?? null, now ?? null);
}

function sumVolume(bars: readonly Bar[], decisionTs: number, windowMs: number): number | null {
  let saw = false;
  let total = 0;
  const start = decisionTs - windowMs;
  for (const bar of bars) {
    if (bar.ts > decisionTs || bar.ts <= start) continue;
    if (!Number.isFinite(bar.volume)) return null;
    saw = true;
    total += bar.volume;
  }
  return saw ? total : null;
}

/**
 * Compact, deterministic view of the market as of `decisionTs`.
 * Every field is a function of bars at or before that timestamp and of the account passed in.
 */
export function buildSnapshot(input: BuildSnapshotInput): Snapshot {
  const usable = input.bars
    .filter((bar) => bar.ts <= input.decisionTs)
    .slice()
    .sort((a, b) => a.ts - b.ts);

  const last = usable[usable.length - 1] ?? null;
  const mid = last && last.bid > 0 && last.ask > 0 ? (last.bid + last.ask) / 2 : null;
  const spread = last && last.bid > 0 && last.ask > 0 ? last.ask - last.bid : null;
  const spreadBps = mid != null && spread != null && mid > 0 ? (spread / mid) * 10_000 : null;

  let imbalance: number | null = null;
  if (last) {
    const depth = last.bidSize + last.askSize;
    imbalance = depth > 0 ? (last.bidSize - last.askSize) / depth : null;
  }

  const mids = usable
    .map((bar) => (bar.bid > 0 && bar.ask > 0 ? (bar.bid + bar.ask) / 2 : null))
    .filter((value): value is number => value != null);

  const longSlice = mids.slice(-RETURN_WINDOWS.long);
  const realized = sampleStdev(logReturns(longSlice));

  let distToHigh: number | null = null;
  let distToLow: number | null = null;
  if (mid != null && longSlice.length > 0) {
    const high = Math.max(...longSlice);
    const low = Math.min(...longSlice);
    distToHigh = mid > 0 ? (high - mid) / mid : null;
    distToLow = mid > 0 ? (mid - low) / mid : null;
  }

  const distToRangeLow = mid != null && mid > 0 ? (mid - input.range.low) / mid : null;
  const distToRangeHigh = mid != null && mid > 0 ? (input.range.high - mid) / mid : null;

  const peak = input.account.peakEquity;
  const drawdown = peak > 0 ? Math.max(0, (peak - input.account.equity) / peak) : null;

  const volume6h = sumVolume(usable, input.decisionTs, VOLUME_EXIT.recentMs);
  const volume24h = sumVolume(usable, input.decisionTs, VOLUME_EXIT.dayMs);

  const stale =
    last == null || input.decisionTs - last.ts > input.barIntervalMs * 2;
  const dataStopped = stale || volume6h == null || volume24h == null;

  const num = (value: number | null, places = 6): number | null =>
    value == null || !Number.isFinite(value) ? null : round(value, places);

  return {
    asOf: input.decisionTs,
    market: input.market,
    mid: num(mid),
    spread: num(spread),
    spreadBps: num(spreadBps, 4),
    imbalance: num(imbalance),
    realizedVol: num(realized),
    returns: {
      short: num(priceReturn(mids, RETURN_WINDOWS.short)),
      medium: num(priceReturn(mids, RETURN_WINDOWS.medium)),
      long: num(priceReturn(mids, RETURN_WINDOWS.long)),
    },
    inventory: round(input.account.inventory),
    drawdown: num(drawdown),
    funding: last ? num(last.funding) : null,
    distToHigh: num(distToHigh),
    distToLow: num(distToLow),
    distToRangeLow: num(distToRangeLow),
    distToRangeHigh: num(distToRangeHigh),
    fillRate: num(input.account.fillRate),
    gasPerReplace: input.gasPerReplace,
    volume6h: volume6h == null ? null : round(volume6h, 4),
    volume24h: volume24h == null ? null : round(volume24h, 4),
    dataStopped,
    barsUsed: usable.length,
  };
}
