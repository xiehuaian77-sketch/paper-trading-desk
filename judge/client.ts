import { PINNED_MODEL } from "../shared/constants.js";
import {
  JudgeDownError,
  JudgeGenericError,
  JudgeMalformedError,
  JudgeRateLimitError,
  JudgeTimeoutError,
} from "./errors.js";
import type { JudgeClient, JudgeRequest, JudgeResult } from "./types.js";

/**
 * Desk-side client. Sends the desk secret and never sees the TypeSafe key.
 */
export class HttpJudgeClient implements JudgeClient {
  constructor(
    private readonly baseUrl: string,
    private readonly secret: string,
  ) {}

  async ask(request: JudgeRequest, options: { timeoutMs: number; signal?: AbortSignal }): Promise<JudgeResult> {
    const timeout = AbortSignal.timeout(options.timeoutMs);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    let response: Response;
    try {
      response = await fetch(new URL("/judge", this.baseUrl), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-desk-secret": this.secret,
        },
        body: JSON.stringify({
          model: PINNED_MODEL,
          state: request.state,
          questions: request.questions,
        }),
        signal,
      });
    } catch (error) {
      if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
        throw new JudgeTimeoutError();
      }
      throw new JudgeDownError();
    }
    if (response.status === 400) throw new JudgeMalformedError();
    if (response.status === 429) throw new JudgeRateLimitError();
    if (response.status === 401) throw new JudgeGenericError("Judge rejected the desk secret.");
    if (response.status === 503 || response.status === 502) throw new JudgeDownError();
    if (!response.ok) throw new JudgeGenericError(`Judge HTTP ${response.status}`);
    const body = (await response.json()) as JudgeResult;
    if (!body || typeof body.model !== "string" || !body.answers) {
      throw new JudgeGenericError("Judge response is missing answers.");
    }
    return body;
  }
}
