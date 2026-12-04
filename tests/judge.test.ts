import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { gamblerQuestions } from "../questions/gambler.js";
import { houseQuestions } from "../questions/house.js";
import { spyQuestions } from "../questions/spy.js";
import { assertChoicesHaveOther, batteryFor } from "../questions/index.js";
import { HttpJudgeClient, startJudge } from "../judge/index.js";
import { askTypeSafe } from "../judge/typesafe.js";
import { mockJudge } from "../judge/mock.js";
import { PINNED_MODEL } from "../shared/constants.js";

describe("judge", () => {
  it("keeps an other option on every choice and one battery per bot", () => {
    for (const bot of ["gambler", "house", "spy"] as const) {
      const battery = batteryFor(bot);
      assertChoicesHaveOther(battery);
      assert.ok(Object.keys(battery).length >= 4);
    }
    assert.ok(gamblerQuestions.regime && gamblerQuestions.action);
    assert.ok(houseQuestions.range_state && houseQuestions.toxic_flow);
    assert.ok(spyQuestions.wallet_record && spyQuestions.rug);
  });

  it("returns the pinned model from the mock and refuses an alias at the server", async () => {
    const mocked = mockJudge(
      { returns: { long: 0.05, short: 0.01 }, realizedVol: 0.001, imbalance: 0.4, spread: 0.08, mid: 100 },
      gamblerQuestions,
    );
    assert.equal(mocked.model, PINNED_MODEL);
    assert.equal(mocked.answers.action?.type, "choice");

    const judge = await startJudge({ port: 0, secret: "desk-secret-test", mode: "mock" });
    try {
      const health = await fetch(`${judge.url}/health`);
      const healthBody = (await health.json()) as { model: string; mode: string };
      assert.equal(healthBody.model, PINNED_MODEL);
      assert.equal(JSON.stringify(healthBody).includes("desk-secret-test"), false);

      const missing = await fetch(`${judge.url}/judge`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      assert.equal(missing.status, 401);

      const alias = await fetch(`${judge.url}/judge`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-desk-secret": "desk-secret-test" },
        body: JSON.stringify({ model: "jev-latest", state: { mid: 1 }, questions: gamblerQuestions }),
      });
      assert.equal(alias.status, 400);
      const aliasBody = (await alias.json()) as { error: string };
      assert.equal(aliasBody.error, "malformed_question");

      const client = new HttpJudgeClient(judge.url, "desk-secret-test");
      const answered = await client.ask(
        {
          state: { returns: { long: 0.05, short: 0.01 }, realizedVol: 0.001, imbalance: 0.4, spread: 0.08, mid: 100 },
          questions: gamblerQuestions,
        },
        { timeoutMs: 1_000 },
      );
      assert.equal(answered.model, PINNED_MODEL);
      assert.equal(JSON.stringify(answered).includes("desk-secret-test"), false);
    } finally {
      await judge.close();
    }
  });

  it("sends the pinned model through the official SDK and does not retry a 400", async () => {
    const bodies: unknown[] = [];
    let calls = 0;
    const fetchImpl: typeof fetch = async (input, init) => {
      calls += 1;
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      assert.match(url, /\/v1\/systemone$/);
      const headers = new Headers(init?.headers);
      assert.equal(headers.get("authorization"), "Bearer test-key-not-real");
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(
        JSON.stringify({
          model: PINNED_MODEL,
          answers: { buying_pressure: { type: "noul", noul: 0.5 } },
          usage: { input_tokens: 12, output_tokens: 1 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };
    const buying = gamblerQuestions.buying_pressure;
    assert.ok(buying);
    const ok = await askTypeSafe({ mid: 100 }, { buying_pressure: buying }, {
      apiKey: "test-key-not-real",
      timeoutMs: 1_000,
      fetchImpl,
    });
    assert.equal(ok.model, PINNED_MODEL);
    assert.equal((bodies[0] as { model: string }).model, PINNED_MODEL);
    assert.equal(JSON.stringify(bodies[0]).includes("jev-latest"), false);

    let failures = 0;
    const failing: typeof fetch = async () => {
      failures += 1;
      return new Response(JSON.stringify({ error: "malformed question" }), {
        status: 400,
        headers: { "content-type": "application/json" },
      });
    };
    await assert.rejects(
      () =>
        askTypeSafe({ mid: 100 }, gamblerQuestions, {
          apiKey: "test-key-not-real",
          timeoutMs: 1_000,
          fetchImpl: failing,
        }),
      /Malformed|rejected the question/,
    );
    assert.equal(failures, 1);
    assert.equal(calls, 1);
  });
});
