import {
  APIConnectionError,
  APITimeoutError,
  BadRequestError,
  InternalServerError,
  RateLimitError,
  TypeSafeClient,
  type Questions,
  type SystemOneRequest,
} from "@typesafe-ai/sdk";
import { PINNED_MODEL } from "../shared/constants.js";
import { JudgeDownError, JudgeGenericError, JudgeMalformedError, JudgeRateLimitError, JudgeTimeoutError } from "./errors.js";
import type { JudgeResult } from "./types.js";

export interface TypeSafeAskOptions {
  apiKey: string;
  timeoutMs: number;
  signal?: AbortSignal;
  /** Test seam. Production uses the platform fetch. */
  fetchImpl?: typeof fetch;
}

/**
 * One System One call through the official SDK.
 * The model field is the pinned id. Aliases are refused before the request is built.
 * SDK retries are off; the desk ladder owns backoff, and it never retries a malformed question.
 */
export async function askTypeSafe(
  state: unknown,
  questions: Questions,
  options: TypeSafeAskOptions,
): Promise<JudgeResult> {
  if (state == null) throw new JudgeMalformedError("State is required.");
  if (!questions || Object.keys(questions).length === 0) {
    throw new JudgeMalformedError("The battery is empty.");
  }
  const client = new TypeSafeClient({
    apiKey: options.apiKey,
    defaultModel: PINNED_MODEL,
    timeout: options.timeoutMs,
    compression: false,
    logLevel: "off",
    retry: { maxRetries: 0 },
    fetch: options.fetchImpl,
  });
  try {
    const result = await client.systemOne(
      {
        state: state as SystemOneRequest["state"],
        questions,
        model: PINNED_MODEL,
      },
      { timeout: options.timeoutMs, signal: options.signal, retry: { maxRetries: 0 } },
    );
    return {
      model: result.model,
      answers: result.answers as JudgeResult["answers"],
      usage: {
        input_tokens: result.usage.input_tokens,
        output_tokens: result.usage.output_tokens,
      },
    };
  } catch (error) {
    throw mapTypeSafeError(error);
  }
}

function mapTypeSafeError(error: unknown): Error {
  if (error instanceof JudgeMalformedError) return error;
  if (error instanceof BadRequestError) return new JudgeMalformedError("TypeSafe rejected the question.");
  if (error instanceof RateLimitError) return new JudgeRateLimitError();
  if (error instanceof APITimeoutError) return new JudgeTimeoutError();
  if (error instanceof APIConnectionError || error instanceof InternalServerError) return new JudgeDownError();
  if (error instanceof Error && /malformed/i.test(error.message)) return new JudgeMalformedError(error.message);
  return new JudgeGenericError(error instanceof Error ? error.message : "TypeSafe request failed");
}
