import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { Questions } from "@typesafe-ai/sdk";
import { LOCAL_DESK_SECRET, PINNED_MODEL } from "../shared/constants.js";
import { JudgeMalformedError } from "./errors.js";
import { mockJudge } from "./mock.js";
import { askTypeSafe } from "./typesafe.js";
import type { JudgeResult } from "./types.js";

export interface JudgeServerOptions {
  port: number;
  secret: string;
  mode: "mock" | "typesafe";
  apiKey?: string;
  fetchImpl?: typeof fetch;
}

export interface RunningJudge {
  url: string;
  mode: "mock" | "typesafe";
  close(): Promise<void>;
}

/**
 * The only process that may hold a TypeSafe key.
 * It checks the desk secret, forwards one battery, and returns the answers unchanged.
 * It does not apply a threshold and it does not size an order.
 */
export async function startJudge(options: JudgeServerOptions): Promise<RunningJudge> {
  if (options.mode === "typesafe") {
    if (!options.apiKey) {
      throw new Error("JUDGE_MODE=typesafe requires TYPESAFE_API_KEY on the judge process.");
    }
    if (!options.secret || options.secret === LOCAL_DESK_SECRET) {
      throw new Error("Set a non-default DESK_SECRET before pointing the judge at TypeSafe.");
    }
  }
  const server = createServer((req, res) => {
    void handle(req, res, options).catch(() => {
      send(res, 500, { error: "error" });
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Judge failed to bind.");
  return {
    url: `http://127.0.0.1:${address.port}`,
    mode: options.mode,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

async function handle(req: IncomingMessage, res: ServerResponse, options: JudgeServerOptions): Promise<void> {
  if (req.method === "GET" && req.url === "/health") {
    send(res, 200, { ok: true, mode: options.mode, model: PINNED_MODEL });
    return;
  }
  if (req.method !== "POST" || req.url !== "/judge") {
    send(res, 404, { error: "not_found" });
    return;
  }
  const provided = header(req, "x-desk-secret");
  if (!secretsMatch(provided, options.secret)) {
    send(res, 401, { error: "unauthorized" });
    return;
  }
  let body: unknown;
  try {
    body = JSON.parse(await readBody(req));
  } catch {
    send(res, 400, { error: "malformed_question", message: "Body is not JSON." });
    return;
  }
  try {
    const request = parseRequest(body);
    const result =
      options.mode === "mock"
        ? mockJudge(request.state, request.questions)
        : await askTypeSafe(request.state, request.questions, {
            apiKey: options.apiKey ?? "",
            timeoutMs: 10_000,
            fetchImpl: options.fetchImpl,
          });
    send(res, 200, result);
  } catch (error) {
    if (error instanceof JudgeMalformedError) {
      send(res, 400, { error: "malformed_question" });
      return;
    }
    const kind = error instanceof Error && "kind" in error ? (error as { kind?: string }).kind : "error";
    if (kind === "rate_limited") {
      send(res, 429, { error: "rate_limited" });
      return;
    }
    if (kind === "down" || kind === "slow") {
      send(res, 503, { error: "down" });
      return;
    }
    send(res, 502, { error: "error" });
  }
}

function parseRequest(body: unknown): { state: Record<string, unknown>; questions: Questions } {
  if (!body || typeof body !== "object") throw new JudgeMalformedError("Request body is empty.");
  const record = body as Record<string, unknown>;
  if (record.model !== PINNED_MODEL) {
    throw new JudgeMalformedError("Model is not the pinned version.");
  }
  if (!record.state || typeof record.state !== "object" || Array.isArray(record.state)) {
    throw new JudgeMalformedError("State must be an object.");
  }
  if (!record.questions || typeof record.questions !== "object" || Array.isArray(record.questions)) {
    throw new JudgeMalformedError("Questions are missing.");
  }
  const questions = record.questions as Record<string, unknown>;
  const ids = Object.keys(questions);
  if (ids.length === 0) throw new JudgeMalformedError("The battery is empty.");
  for (const id of ids) {
    const question = questions[id];
    if (!question || typeof question !== "object" || !("type" in question)) {
      throw new JudgeMalformedError(`Question ${id} has no type.`);
    }
  }
  return {
    state: record.state as Record<string, unknown>,
    questions: questions as Questions,
  };
}

function header(req: IncomingMessage, name: string): string {
  const value = req.headers[name];
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

function secretsMatch(provided: string, expected: string): boolean {
  const left = Buffer.from(provided);
  const right = Buffer.from(expected);
  if (left.length === 0 || left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function send(res: ServerResponse, status: number, body: JudgeResult | Record<string, unknown>): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}
