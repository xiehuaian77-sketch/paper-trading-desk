import type { Fill, SubmitResult, WorkingOrder } from "./types.js";

/**
 * Confidence is not permission. A model answer does not prove an order filled.
 * The desk opens a book position only after this returns true.
 */
export function verifyFill(result: SubmitResult): result is Fill {
  if (result.status !== "filled") return false;
  if (!(result.qty > 0) || !Number.isFinite(result.qty)) return false;
  if (!(result.price > 0) || !Number.isFinite(result.price)) return false;
  if (!Number.isFinite(result.fee) || result.fee < 0) return false;
  if (!Number.isFinite(result.gas) || result.gas < 0) return false;
  return true;
}

export function verifyWorking(result: SubmitResult): result is WorkingOrder {
  if (result.status !== "working") return false;
  if (!(result.qty > 0) || !(result.limitPrice > 0)) return false;
  return true;
}
