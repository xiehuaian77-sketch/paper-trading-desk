export type JudgeErrorKind = "slow" | "down" | "rate_limited" | "malformed_question" | "error";

export type LadderAction =
  | { type: "hold"; reason: string }
  | { type: "flatten"; reason: string }
  | { type: "halt"; reason: string }
  | { type: "retry"; delayMs: number; reason: string };

export interface LadderState {
  consecutiveErrors: number;
  questionsFrozen: boolean;
}

export interface LadderConfig {
  /** How many rate-limit retries to attempt before holding. */
  maxRateLimitRetries: number;
  backoffInitialMs: number;
  backoffMaxMs: number;
  /** Generic errors plus exhausted rate limits plus API-down events share this counter. */
  repeatedErrorLimit: number;
}

export const DEFAULT_LADDER: LadderConfig = {
  maxRateLimitRetries: 2,
  backoffInitialMs: 200,
  backoffMaxMs: 2_000,
  repeatedErrorLimit: 3,
};

export function initialLadderState(): LadderState {
  return { consecutiveErrors: 0, questionsFrozen: false };
}

export function backoffDelay(attempt: number, config: LadderConfig): number {
  const raw = config.backoffInitialMs * 2 ** attempt;
  return Math.min(config.backoffMaxMs, raw);
}

/**
 * What the desk does with a failed judge call.
 * Malformed questions are never retried. Slow calls hold.
 * API down pulls quotes by returning flatten. Repeated errors halt.
 * Rate limits back off while the deadline still has room.
 */
export function nextLadderAction(
  state: LadderState,
  kind: JudgeErrorKind,
  attempt: number,
  remainingMs: number,
  config: LadderConfig = DEFAULT_LADDER,
): { action: LadderAction; state: LadderState } {
  if (kind === "malformed_question" || state.questionsFrozen) {
    return {
      action: { type: "hold", reason: "malformed_question" },
      state: { ...state, questionsFrozen: true },
    };
  }
  if (kind === "slow") {
    return { action: { type: "hold", reason: "deadline" }, state };
  }
  if (kind === "rate_limited") {
    const delayMs = backoffDelay(attempt, config);
    if (attempt < config.maxRateLimitRetries && delayMs <= remainingMs) {
      return { action: { type: "retry", delayMs, reason: "rate_limited" }, state };
    }
    return countFailure(state, config, "rate_limited_exhausted");
  }
  if (kind === "down") {
    const next = state.consecutiveErrors + 1;
    if (next >= config.repeatedErrorLimit) {
      return {
        action: { type: "halt", reason: "repeated_errors" },
        state: { ...state, consecutiveErrors: next },
      };
    }
    return {
      action: { type: "flatten", reason: "api_down" },
      state: { ...state, consecutiveErrors: next },
    };
  }
  return countFailure(state, config, "error");
}

function countFailure(
  state: LadderState,
  config: LadderConfig,
  reason: string,
): { action: LadderAction; state: LadderState } {
  const next = state.consecutiveErrors + 1;
  const updated = { ...state, consecutiveErrors: next };
  if (next >= config.repeatedErrorLimit) {
    return { action: { type: "halt", reason: "repeated_errors" }, state: updated };
  }
  return { action: { type: "hold", reason }, state: updated };
}

export function noteSuccess(state: LadderState): LadderState {
  return { ...state, consecutiveErrors: 0 };
}
