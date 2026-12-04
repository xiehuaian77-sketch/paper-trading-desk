export type BenchReason =
  | "wide_spread"
  | "no_volume"
  | "crossed_book"
  | "too_early"
  | "missing_price"
  | "low_holders"
  | "concentration"
  | "honeypot"
  | "mint_authority"
  | "liquidity_unlocked"
  | "one_call_failed"
  | "jev_skip"
  | "jev_rug"
  | "jev_unskilled"
  | "not_selected"
  | "judge_unavailable"
  | "economics"
  | "range_guard"
  | "max_position"
  | "leverage";

/**
 * How long a rejection stays benched. The reason sets the clock.
 * A honeypot does not stop being a honeypot. "Too early" is tellable in twenty minutes.
 */
export const BENCH_MS: Record<BenchReason, number> = {
  wide_spread: 5 * 60_000,
  no_volume: 15 * 60_000,
  crossed_book: 60_000,
  too_early: 20 * 60_000,
  missing_price: 5 * 60_000,
  low_holders: 60 * 60_000,
  concentration: 6 * 60 * 60_000,
  honeypot: Number.POSITIVE_INFINITY,
  mint_authority: 7 * 24 * 60 * 60_000,
  liquidity_unlocked: 24 * 60 * 60_000,
  one_call_failed: 10 * 60_000,
  jev_skip: 15 * 60_000,
  jev_rug: 24 * 60 * 60_000,
  jev_unskilled: 60 * 60_000,
  not_selected: 10 * 60_000,
  judge_unavailable: 5 * 60_000,
  economics: 15 * 60_000,
  range_guard: 30 * 60_000,
  max_position: 5 * 60_000,
  leverage: 15 * 60_000,
};

interface BenchEntry {
  reason: BenchReason;
  until: number;
}

export class Bench {
  private readonly entries = new Map<string, BenchEntry>();

  put(id: string, reason: BenchReason, now: number): void {
    const duration = BENCH_MS[reason];
    const until = duration === Number.POSITIVE_INFINITY ? Number.POSITIVE_INFINITY : now + duration;
    this.entries.set(id, { reason, until });
  }

  blocked(id: string, now: number): boolean {
    const entry = this.entries.get(id);
    if (!entry) return false;
    if (entry.until === Number.POSITIVE_INFINITY) return true;
    if (now < entry.until) return true;
    this.entries.delete(id);
    return false;
  }

  reason(id: string): BenchReason | null {
    return this.entries.get(id)?.reason ?? null;
  }

  /** Remaining time in ms. Null when the id is not benched. Infinity when it never expires. */
  remaining(id: string, now: number): number | null {
    const entry = this.entries.get(id);
    if (!entry) return null;
    if (entry.until === Number.POSITIVE_INFINITY) return Number.POSITIVE_INFINITY;
    return Math.max(0, entry.until - now);
  }
}
