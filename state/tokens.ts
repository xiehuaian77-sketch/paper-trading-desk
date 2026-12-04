import { TOKEN_BUDGET } from "../shared/constants.js";

/**
 * Conservative token estimate: 4 characters per token.
 * The judge state is required to stay under {@link TOKEN_BUDGET}.
 */
export function estimateTokens(value: unknown): number {
  const json = JSON.stringify(value);
  return Math.ceil(json.length / 4);
}

export function withinTokenBudget(value: unknown, budget = TOKEN_BUDGET): boolean {
  return estimateTokens(value) < budget;
}
