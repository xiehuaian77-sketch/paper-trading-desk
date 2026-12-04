import { choice, noul, score, type Questions } from "@typesafe-ai/sdk";

/**
 * House battery. The grid's reservation price and quote size stay in code.
 * "Breaking out" is the expensive mistake, so it has its own option.
 */
export const houseQuestions: Questions = {
  range_state: choice("Range state?", {
    inside: "Price is inside the band the grid was built for.",
    "testing an edge": "Price is pressing one edge of the band but has not left it.",
    "breaking out": "Price is leaving the band.",
    other: "None of the named range states fit.",
  }),
  toxic_flow: noul("Is the incoming flow toxic?", {
    true: "Informed flow is picking resting quotes off.",
    false: "Flow looks uninformed. Resting quotes are not being adversely selected.",
  }),
  quote_environment: score("Is this an environment worth quoting into at all?", [
    "Hostile. Quoting here is giving away edge.",
    "Poor. The market is only tradable with a much wider spread.",
    "Acceptable. Quoting is reasonable at the spread code computed.",
    "Favorable. Two-way flow in a stable range.",
  ]),
  volume_flowing: noul("Is volume still flowing through this market?", {
    true: "Prints are still arriving at the recent pace.",
    false: "The market has gone quiet relative to its own pace.",
  }),
};
