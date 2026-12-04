import { choice, noul, score, type Questions } from "@typesafe-ai/sdk";

/**
 * Gambler battery from the desk spec. One judgment per question.
 * Asked together, once per decision. The action choice includes "other"
 * so a bad book is not forced into long, short, or hold.
 */
export const gamblerQuestions: Questions = {
  regime: choice("What regime is this?", {
    trending: "Price has a persistent directional drift.",
    "mean-reverting": "Price oscillates around a stable level.",
    chaotic: "No stable structure. Jumps and noise dominate.",
    other: "None of the named regimes fit.",
  }),
  buying_pressure: noul("Is buying pressure building right now?", {
    true: "Aggressive buyers are lifting the offer and the bid is building.",
    false: "Selling or two-way flow. Buying pressure is not building.",
  }),
  setup: score("How well does this match the setup in my rulebook?", [
    "No match. The rulebook setup is absent.",
    "Weak resemblance. One condition of the setup is present.",
    "Partial match. The main conditions of the setup are present.",
    "Clear match. The rulebook setup is present.",
  ]),
  action: choice("Best action?", {
    long: "Buy, betting the next move is up.",
    short: "Sell, betting the next move is down.",
    hold: "Do not put on a directional position.",
    other: "None of long, short, or hold is a fit.",
  }),
  execution_degraded: noul("Has execution quality degraded in the last minutes?", {
    true: "The spread blew out or the book thinned in the last minutes.",
    false: "The book is as tradable as it was earlier in the window.",
  }),
};
