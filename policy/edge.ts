import type { Snapshot } from "../state/snapshot.js";
import type { BotKind } from "../questions/index.js";

/**
 * Expected edge in currency units, from code.
 * A null return or a missing spread is zero edge, which the economics check rejects.
 */
export function expectedEdge(
  bot: BotKind,
  snapshot: Snapshot,
  notional: number,
  walletWinRate: number | null = null,
): number {
  if (!(notional > 0)) return 0;
  if (bot === "gambler") {
    const move = snapshot.returns.long;
    if (move == null) return 0;
    return Math.abs(move) * notional * 0.25;
  }
  if (bot === "house") {
    if (snapshot.spread == null || snapshot.mid == null || snapshot.mid <= 0) return 0;
    const qty = notional / snapshot.mid;
    return (snapshot.spread / 2) * qty;
  }
  if (walletWinRate == null) return 0;
  return Math.max(0, walletWinRate - 0.5) * notional * 0.1;
}
