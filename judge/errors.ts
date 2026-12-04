export type JudgeFailureKind = "slow" | "down" | "rate_limited" | "malformed_question" | "error";

export class JudgeTimeoutError extends Error {
  readonly kind = "slow" as const;
  constructor() {
    super("Decision missed the deadline");
    this.name = "JudgeTimeoutError";
  }
}

export class JudgeDownError extends Error {
  readonly kind = "down" as const;
  constructor(message = "Judge is unreachable") {
    super(message);
    this.name = "JudgeDownError";
  }
}

export class JudgeRateLimitError extends Error {
  readonly kind = "rate_limited" as const;
  constructor() {
    super("Judge rate limit");
    this.name = "JudgeRateLimitError";
  }
}

export class JudgeMalformedError extends Error {
  readonly kind = "malformed_question" as const;
  constructor(message = "Malformed question") {
    super(message);
    this.name = "JudgeMalformedError";
  }
}

export class JudgeGenericError extends Error {
  readonly kind = "error" as const;
  constructor(message = "Judge error") {
    super(message);
    this.name = "JudgeGenericError";
  }
}

export function classifyJudgeError(error: unknown): JudgeFailureKind {
  if (error instanceof JudgeTimeoutError) return "slow";
  if (error instanceof JudgeDownError) return "down";
  if (error instanceof JudgeRateLimitError) return "rate_limited";
  if (error instanceof JudgeMalformedError) return "malformed_question";
  if (error instanceof JudgeGenericError) return "error";
  if (error && typeof error === "object" && "kind" in error) {
    const kind = (error as { kind?: string }).kind;
    if (
      kind === "slow" ||
      kind === "down" ||
      kind === "rate_limited" ||
      kind === "malformed_question" ||
      kind === "error"
    ) {
      return kind;
    }
  }
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) return "slow";
  return "error";
}
