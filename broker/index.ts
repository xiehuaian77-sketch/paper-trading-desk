export { createLiveBroker } from "./live.js";
export { PaperBroker } from "./paper.js";
export type {
  Broker,
  BrokerPosition,
  Fill,
  OrderReject,
  OrderRequest,
  SubmitResult,
  WorkingOrder,
} from "./types.js";
export { verifyFill, verifyWorking } from "./verify.js";
import { createLiveBroker } from "./live.js";
import { PaperBroker } from "./paper.js";

/** Paper is the only broker this process will build. `live` throws. */
export function createBroker(kind: "paper" | "live", startingCash?: number): PaperBroker {
  if (kind === "live") {
    createLiveBroker();
  }
  return new PaperBroker(startingCash);
}
