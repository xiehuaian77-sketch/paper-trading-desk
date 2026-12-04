import type { Questions } from "@typesafe-ai/sdk";
import { gamblerQuestions } from "./gambler.js";
import { houseQuestions } from "./house.js";
import { spyQuestions } from "./spy.js";

export type BotKind = "gambler" | "house" | "spy";

export { gamblerQuestions, houseQuestions, spyQuestions };

const BATTERIES: Record<BotKind, Questions> = {
  gambler: gamblerQuestions,
  house: houseQuestions,
  spy: spyQuestions,
};

/** The full battery for one bot. Callers send it in a single judge request. */
export function batteryFor(bot: BotKind): Questions {
  return BATTERIES[bot];
}

export function assertChoicesHaveOther(questions: Questions): void {
  for (const [id, question] of Object.entries(questions)) {
    if (question.type !== "choice") continue;
    if (!Object.prototype.hasOwnProperty.call(question.criteria, "other")) {
      throw new Error(`Choice "${id}" is missing the "other" option.`);
    }
  }
}
