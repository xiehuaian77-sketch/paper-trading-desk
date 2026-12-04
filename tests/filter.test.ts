import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Bench } from "../filter/bench.js";
import { judgeStop, runFunnel, type Candidate } from "../filter/funnel.js";

function candidate(over: Partial<Candidate> = {}): Candidate {
  return {
    id: "token",
    market: "TOKEN",
    assetClass: "token",
    bid: 1,
    ask: 1.001,
    volume: 100,
    spreadBps: 10,
    ageMinutes: 200,
    holders: 100,
    top10Pct: 0.1,
    honeypot: false,
    mintAuthorityOpen: false,
    liquidityLocked: true,
    judgeState: { ok: true },
    ...over,
  };
}

describe("filter", () => {
  it("fires the free cut before a one-call or a judge", async () => {
    let oneCalls = 0;
    let judges = 0;
    const result = await runFunnel([candidate({ id: "wide", spreadBps: 80, honeypot: true, holders: null })], {
      now: 0,
      bench: new Bench(),
      oneCall: async (item) => {
        oneCalls += 1;
        return item;
      },
      askJudge: async () => {
        judges += 1;
        return { accept: true, rank: 1, reason: "jev_skip" };
      },
    });
    assert.equal(oneCalls, 0);
    assert.equal(judges, 0);
    assert.equal(result.rejections[0]?.check, "free.wide_spread");
    assert.equal(result.pick, null);
  });

  it("asks the judge only after hard facts pass, and benches a honeypot forever", async () => {
    const bench = new Bench();
    let judges = 0;
    const first = await runFunnel([candidate({ id: "honey", honeypot: true })], {
      now: 0,
      bench,
      oneCall: async (item) => item,
      askJudge: async () => {
        judges += 1;
        return { accept: true, rank: 1, reason: "jev_skip" };
      },
    });
    assert.equal(judges, 0);
    assert.equal(first.rejections[0]?.check, "hard.honeypot");
    assert.equal(first.rejections[0]?.benchForever, true);
    assert.equal(bench.blocked("honey", 10 * 365 * 24 * 60 * 60 * 1000), true);

    const later = await runFunnel([candidate({ id: "honey", honeypot: false })], {
      now: 60_000,
      bench,
      oneCall: async (item) => item,
      askJudge: async () => {
        judges += 1;
        return { accept: true, rank: 1, reason: "jev_skip" };
      },
    });
    assert.equal(judges, 0);
    assert.equal(later.rejections[0]?.check, "free.benched");
    assert.equal(later.rejections[0]?.reason, "honeypot");
  });

  it("fetches holders only when they are not already in hand, then applies the hard count", async () => {
    const seen: string[] = [];
    const result = await runFunnel([candidate({ id: "thin", holders: null, top10Pct: null })], {
      now: 0,
      bench: new Bench(),
      oneCall: async (item) => {
        seen.push(item.id);
        return { ...item, holders: 12, top10Pct: 0.2 };
      },
      askJudge: async () => {
        throw new Error("judge should not be asked");
      },
    });
    assert.deepEqual(seen, ["thin"]);
    assert.equal(result.rejections[0]?.check, "hard.low_holders");
    assert.equal(result.calls.judge.length, 0);
  });

  it("benches a token that is too early for twenty minutes", () => {
    const bench = new Bench();
    const now = 1_000_000;
    bench.put("young", "too_early", now);
    assert.equal(bench.blocked("young", now + 20 * 60_000 - 1), true);
    assert.equal(bench.blocked("young", now + 20 * 60_000), false);
  });

  it("picks one survivor and benches the rest as not selected", async () => {
    const result = await runFunnel(
      [candidate({ id: "a", market: "A" }), candidate({ id: "b", market: "B" })],
      {
        now: 0,
        bench: new Bench(),
        oneCall: async (item) => item,
        askJudge: async (item) => ({ accept: true, rank: item.id === "b" ? 0.9 : 0.2, reason: "jev_skip" }),
      },
    );
    assert.equal(result.pick?.candidate.id, "b");
    assert.equal(result.rejections.find((row) => row.candidateId === "a")?.check, "final.not_selected");
  });

  it("stops the scan when the judge ladder says to stop", async () => {
    const judged: string[] = [];
    const result = await runFunnel(
      [candidate({ id: "first" }), candidate({ id: "second" })],
      {
        now: 0,
        bench: new Bench(),
        oneCall: async (item) => item,
        askJudge: async (item) => {
          judged.push(item.id);
          throw judgeStop("flatten", "down");
        },
      },
    );
    assert.deepEqual(judged, ["first"]);
    assert.equal(result.stop?.ladder, "flatten");
    assert.equal(result.pick, null);
  });
});
