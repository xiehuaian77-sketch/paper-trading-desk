import type { Questions } from "@typesafe-ai/sdk";
import type { JudgeAnswers } from "../policy/answers.js";

export interface JudgeUsage {
  input_tokens: number | null;
  output_tokens: number | null;
}

/** Raw System One result. The judge does not turn this into an order. */
export interface JudgeResult {
  model: string;
  answers: JudgeAnswers;
  usage: JudgeUsage;
}

export interface JudgeRequest {
  state: Record<string, unknown>;
  questions: Questions;
}

export interface JudgeCallOptions {
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface JudgeClient {
  ask(request: JudgeRequest, options: JudgeCallOptions): Promise<JudgeResult>;
}
