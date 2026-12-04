import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { askWithLadder } from "../judge/ask.js";
import { JudgeMalformedError, JudgeRateLimitError, JudgeDownError } from "../judge/errors.js";
import type { JudgeClient, JudgeResult } from "../judge/types.js";
import { initialLadderState, nextLadderAction, type LadderState } from "../risk/fallback.js";
import { PINNED_MODEL } from "../shared/constants.js";
import { gamblerQuestions } from "../questions/gambler.js";

function result(): JudgeResult {
  return { model: PINNED_MODEL, answers: {}, usage: { input_tokens: 1, output_tokens: 1 } };
}

describe("fallback ladder", () => {
  it("holds on a slow call and never retries a malformed question", () => {
    const start = initialLadderState();
    const slow = nextLadderAction(start, "slow", 0, 500);
    assert.equal(slow.action.type, "hold");
    assert.equal(slow.action.reason, "deadline");
    assert.equal(slow.state.consecutiveErrors, 0);

    const malformed = nextLadderAction(start, "malformed_question", 0, 500);
    assert.equal(malformed.action.type, "hold");
    assert.equal(malformed.state.questionsFrozen, true);
    const again = nextLadderAction(malformed.state, "rate_limited", 0, 500);
    assert.equal(again.action.reason, "malformed_question");
    assert.equal(again.action.type, "hold");
  });

  it("backs off a rate limit, flattens when the API is down, and halts on repeated errors", () => {
    const limited = nextLadderAction(initialLadderState(), "rate_limited", 0, 1_000, {
      maxRateLimitRetries: 2,
      backoffInitialMs: 200,
      backoffMaxMs: 2_000,
      repeatedErrorLimit: 3,
    });
    assert.equal(limited.action.type, "retry");
    if (limited.action.type === "retry") assert.equal(limited.action.delayMs, 200);

    const down = nextLadderAction(initialLadderState(), "down", 0, 1_000);
    assert.equal(down.action.type, "flatten");

    let state: LadderState = initialLadderState();
    const kinds = ["error", "error", "error"] as const;
    const actions = kinds.map((kind, attempt) => {
      const step = nextLadderAction(state, kind, attempt, 1_000);
      state = step.state;
      return step.action.type;
    });
    assert.deepEqual(actions, ["hold", "hold", "halt"]);
  });

  it("does not call the judge again after a malformed response", async () => {
    let calls = 0;
    const client: JudgeClient = {
      async ask() {
        calls += 1;
        throw new JudgeMalformedError();
      },
    };
    const first = await askWithLadder(client, { state: {}, questions: gamblerQuestions }, 500);
    const second = await askWithLadder(
      client,
      { state: {}, questions: gamblerQuestions },
      500,
      first.state,
    );
    assert.equal(first.attempts, 1);
    assert.equal(second.attempts, 0);
    assert.equal(calls, 1);
    assert.equal(first.action?.type, "hold");
  });

  it("retries a rate limit and then accepts the answer", async () => {
    const delays: number[] = [];
    let calls = 0;
    const client: JudgeClient = {
      async ask() {
        calls += 1;
        if (calls < 3) throw new JudgeRateLimitError();
        return result();
      },
    };
    const outcome = await askWithLadder(
      client,
      { state: {}, questions: gamblerQuestions },
      5_000,
      initialLadderState(),
      { maxRateLimitRetries: 2, backoffInitialMs: 25, backoffMaxMs: 100, repeatedErrorLimit: 3 },
      async (ms) => {
        delays.push(ms);
      },
    );
    assert.equal(outcome.ok, true);
    assert.equal(calls, 3);
    assert.deepEqual(delays, [25, 50]);
  });

  it("holds when the answer misses the deadline and does not retry", async () => {
    let calls = 0;
    const client: JudgeClient = {
      async ask(_request, options) {
        calls += 1;
        await new Promise((resolve, reject) => {
          const timer = setTimeout(resolve, 300);
          options.signal?.addEventListener("abort", () => {
            clearTimeout(timer);
            reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
          });
        });
        return result();
      },
    };
    const outcome = await askWithLadder(client, { state: {}, questions: gamblerQuestions }, 40);
    assert.equal(outcome.ok, false);
    assert.equal(outcome.kind, "slow");
    assert.equal(outcome.action?.type, "hold");
    assert.equal(calls, 1);
  });

  it("flattens on an API-down error from the client", async () => {
    const client: JudgeClient = {
      async ask() {
        throw new JudgeDownError();
      },
    };
    const outcome = await askWithLadder(client, { state: {}, questions: gamblerQuestions }, 500);
    assert.equal(outcome.action?.type, "flatten");
  });
});
