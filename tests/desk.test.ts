import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { runSession } from "../desk/session.js";
import { mockJudge } from "../judge/mock.js";
import type { JudgeClient } from "../judge/types.js";
import { readEvents } from "../logs/logger.js";
import { buildSessionBars } from "../market/feed.js";
import { spyUniverse } from "../market/universe.js";
import { PINNED_MODEL, RISK_DEFAULTS } from "../shared/constants.js";
import { countingBroker, tempDir } from "./support.js";

function mockClient(): JudgeClient {
  return {
    async ask(request) {
      return mockJudge(request.state, request.questions);
    },
  };
}

describe("desk", () => {
  it("shadow logs the order and never calls the broker", async () => {
    const { broker, calls } = countingBroker();
    const bars = buildSessionBars({ seed: 7, tradable: 40 });
    const result = await runSession({
      mode: "shadow",
      bot: "gambler",
      bars,
      logDir: tempDir(),
      judge: mockClient(),
      broker,
      secrets: ["desk-secret-should-not-leak"],
    });
    assert.equal(calls.submit, 0);
    assert.equal(calls.flatten, 0);
    assert.equal(calls.cancelAll, 0);
    assert.equal(result.fills, 0);
    assert.equal(result.pnlAfterFees, 0);
    const events = await readEvents(result.logFile);
    const text = await readFile(result.logFile, "utf8");
    assert.equal(text.includes("desk-secret-should-not-leak"), false);
    assert.ok(events.some((event) => event.type === "decision" && event.action === "enter_long" && event.executed === false));
    assert.ok(events.some((event) => event.type === "answers" && event.model === PINNED_MODEL));
    assert.equal(scansWhileOpen(events, "shadow"), 0);
  });

  it("paper sends the order to the paper broker and keeps a single position", async () => {
    const { broker, calls } = countingBroker();
    const bars = buildSessionBars({ seed: 7, tradable: 40 });
    const result = await runSession({
      mode: "paper",
      bot: "gambler",
      bars,
      logDir: tempDir(),
      judge: mockClient(),
      broker,
    });
    assert.ok(result.fills >= 1);
    assert.ok(calls.submit >= 1);
    const events = await readEvents(result.logFile);
    assert.ok(events.some((event) => event.type === "fill"));
    assert.ok(events.some((event) => event.type === "verify" && event.ok === true));
    assert.equal(scansWhileOpen(events, "paper"), 0);
    const end = events.find((event) => event.type === "session_end");
    assert.equal(end?.pnlAfterFees, result.pnlAfterFees);
  });

  it("holds and does not submit when the judge misses the deadline", async () => {
    const { broker, calls } = countingBroker();
    const bars = buildSessionBars({ seed: 7, tradable: 5 });
    const judge: JudgeClient = {
      async ask(_request, options) {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(resolve, 200);
          options.signal?.addEventListener("abort", () => {
            clearTimeout(timer);
            reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
          });
        });
        return mockJudge({ returns: { long: 0.05, short: 0.01 }, imbalance: 0.4, realizedVol: 0.001, mid: 100, spread: 0.08 }, {
          regime: { type: "choice", instructions: "What regime is this?", criteria: { trending: null, other: null } },
        });
      },
    };
    const result = await runSession({
      mode: "paper",
      bot: "gambler",
      bars,
      logDir: tempDir(),
      judge,
      broker,
      decisionBudgetMs: 30,
    });
    assert.equal(calls.submit, 0);
    assert.equal(result.fills, 0);
    const events = await readEvents(result.logFile);
    assert.ok(events.some((event) => event.type === "ladder" && event.reason === "deadline"));
    assert.ok(events.some((event) => event.type === "decision" && event.action === "hold"));
  });

  it("logs a risk veto and does not submit when the ticket is over the cap", async () => {
    const { broker, calls } = countingBroker();
    const result = await runSession({
      mode: "paper",
      bot: "gambler",
      bars: buildSessionBars({ seed: 7, tradable: 10 }),
      logDir: tempDir(),
      judge: mockClient(),
      broker,
      risk: { ...RISK_DEFAULTS, maxPositionNotionalPerMarket: 1 },
    });
    assert.equal(calls.submit, 0);
    assert.ok(result.vetoes >= 1);
    const events = await readEvents(result.logFile);
    assert.ok(events.some((event) => event.type === "veto" && event.code === "max_position_market"));
  });

  it("rejects a honeypot before the judge and locks the book after the one spy entry", async () => {
    const { broker, calls } = countingBroker();
    let judgeCalls = 0;
    const judge: JudgeClient = {
      async ask(request) {
        judgeCalls += 1;
        return mockJudge(request.state, request.questions);
      },
    };
    const result = await runSession({
      mode: "paper",
      bot: "spy",
      bars: buildSessionBars({ seed: 3, tradable: 6 }),
      listings: spyUniverse(),
      logDir: tempDir(),
      judge,
      broker,
    });
    const events = await readEvents(result.logFile);
    const honeypot = events.filter((event) => event.type === "rejection" && event.candidateId === "honeypot");
    assert.ok(honeypot.length > 0);
    assert.equal(honeypot[0]?.check, "hard.honeypot");
    assert.ok(honeypot.slice(1).every((event) => event.check === "free.benched"));
    assert.ok(events.some((event) => event.type === "rejection" && event.check === "free.wide_spread"));
    assert.ok(events.some((event) => event.type === "rejection" && event.check === "hard.low_holders"));
    assert.equal(scansWhileOpen(events, "paper"), 0);
    assert.ok(calls.submit >= 1);
    assert.ok(result.fills >= 1);
    assert.ok(judgeCalls >= 1);
    const judgedIds = new Set(
      events.filter((event) => event.type === "questions").map((event) => JSON.stringify(event.state)),
    );
    assert.equal([...judgedIds].some((state) => state.includes("HONEY") || state.includes("honeypot")), false);
    const judgedStates = events.filter((event) => event.type === "questions").map((event) => JSON.stringify(event.state));
    assert.ok(judgedStates.length > 0);
    assert.ok(judgedStates.every((state) => !state.includes("resolvesRug") && !state.includes("resolvesSkilled")));
  });
});

function scansWhileOpen(events: { type: string; phase?: unknown; action?: unknown; side?: unknown; hypothetical?: unknown }[], mode: "shadow" | "paper"): number {
  let open = false;
  let scans = 0;
  for (const event of events) {
    if (event.type === "cycle" && event.phase === "scan" && open) scans += 1;
    if (mode === "paper" && event.type === "fill") {
      open = event.side === "buy" ? true : event.side === "sell" ? false : open;
    }
    if (mode === "paper" && event.type === "working") open = true;
    if (mode === "shadow" && event.type === "decision" && event.hypothetical === true && event.action === "enter_long") {
      open = true;
    }
    if (event.type === "decision" && (event.action === "exit" || event.action === "flatten" || event.action === "pull_quotes" || event.action === "kill")) {
      open = false;
    }
  }
  return scans;
}
