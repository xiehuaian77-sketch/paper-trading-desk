import {
  DEFAULT_LADDER,
  initialLadderState,
  nextLadderAction,
  noteSuccess,
  type JudgeErrorKind,
  type LadderAction,
  type LadderConfig,
  type LadderState,
} from "../risk/fallback.js";
import { classifyJudgeError, JudgeTimeoutError } from "./errors.js";
import type { JudgeClient, JudgeRequest, JudgeResult } from "./types.js";

export interface AskOutcome {
  ok: boolean;
  result?: JudgeResult;
  action?: LadderAction;
  kind?: JudgeErrorKind;
  state: LadderState;
  attempts: number;
}

/**
 * Ask the judge once per decision, inside the deadline.
 * Rate limits back off and retry. A malformed question is not sent again.
 * If the clock runs out, the outcome is a hold.
 */
export async function askWithLadder(
  client: JudgeClient,
  request: JudgeRequest,
  budgetMs: number,
  state: LadderState = initialLadderState(),
  config: LadderConfig = DEFAULT_LADDER,
  sleep: (ms: number) => Promise<void> = defaultSleep,
): Promise<AskOutcome> {
  if (state.questionsFrozen) {
    return {
      ok: false,
      action: { type: "hold", reason: "malformed_question" },
      kind: "malformed_question",
      state,
      attempts: 0,
    };
  }
  const started = Date.now();
  let ladder = state;
  let attempt = 0;
  let calls = 0;
  while (true) {
    const remaining = budgetMs - (Date.now() - started);
    if (remaining <= 0) {
      return { ok: false, action: { type: "hold", reason: "deadline" }, kind: "slow", state: ladder, attempts: calls };
    }
    try {
      calls += 1;
      const result = await callWithDeadline(client, request, remaining);
      return { ok: true, result, state: noteSuccess(ladder), attempts: calls };
    } catch (error) {
      const kind = classifyJudgeError(error);
      const step = nextLadderAction(ladder, kind, attempt, Math.max(0, budgetMs - (Date.now() - started)), config);
      ladder = step.state;
      if (step.action.type === "retry") {
        const room = budgetMs - (Date.now() - started);
        if (step.action.delayMs > room) {
          return { ok: false, action: { type: "hold", reason: "deadline" }, kind: "slow", state: ladder, attempts: calls };
        }
        await sleep(step.action.delayMs);
        attempt += 1;
        continue;
      }
      return { ok: false, action: step.action, kind, state: ladder, attempts: calls };
    }
  }
}

async function callWithDeadline(client: JudgeClient, request: JudgeRequest, timeoutMs: number): Promise<JudgeResult> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new JudgeTimeoutError());
    }, timeoutMs);
  });
  const asked = client.ask(request, { timeoutMs, signal: controller.signal });
  void asked.catch(() => undefined);
  try {
    return await Promise.race([asked, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export { initialLadderState };
