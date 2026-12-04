import { choice, noul, type Questions } from "@typesafe-ai/sdk";

/**
 * Spy battery. Hard contract flags are vetoed in code before this is asked.
 * The rug question still sees the flags code computed, including the clean ones.
 */
export const spyQuestions: Questions = {
  wallet_record: choice("This wallet's record looks?", {
    skilled: "The record is repeatable skill: wins, pnl, and stable size.",
    lucky: "A hot streak without stable size or holding behavior.",
    "bot-like": "Mechanical, very short holds, no discretionary trace.",
    "insider-like": "Repeatedly early in a way the public tape does not explain.",
    other: "None of the named record types fit.",
  }),
  move_consistent: noul("Is this move consistent with how this wallet usually trades?", {
    true: "Size and holding time match this wallet's own history.",
    false: "The size or the hold is unlike this wallet's usual trades.",
  }),
  mirror: choice("Mirror it?", {
    full: "Copy the trade at the desk's full mirror size.",
    partial: "Copy the trade at the desk's partial mirror size.",
    skip: "Do not copy this trade.",
    other: "None of full, partial, or skip is a fit.",
  }),
  rug: noul("Given the flags code found, does this token look like a rug?", {
    true: "The flags code computed are the ones that show up on rugs.",
    false: "The flags code computed look ordinary for a token that is not a rug.",
  }),
};
