import type { BenchReason } from "./bench.js";
import { Bench } from "./bench.js";

export interface Candidate {
  id: string;
  market: string;
  /** Book markets skip token facts. Token markets run holder, mint, and honeypot checks. */
  assetClass: "book" | "token";
  bid: number | null;
  ask: number | null;
  volume: number;
  spreadBps: number | null;
  ageMinutes: number;
  /** Null means the count is not in hand and the one-call stage must fetch it. */
  holders: number | null;
  top10Pct: number | null;
  honeypot: boolean;
  mintAuthorityOpen: boolean;
  liquidityLocked: boolean;
  judgeState: Record<string, unknown>;
  /** Carried for the desk. The funnel does not rank on it. */
  meta?: Record<string, unknown>;
}

export interface Rejection {
  candidateId: string;
  check: string;
  reason: BenchReason;
  /** Null when the bench does not expire. */
  benchMs: number | null;
  benchForever: boolean;
}

export interface FunnelSurvivor {
  candidate: Candidate;
  rank: number;
}

export interface JudgeStop extends Error {
  ladder: "hold" | "flatten" | "halt";
  kind: string;
}

export function judgeStop(ladder: JudgeStop["ladder"], kind: string): JudgeStop {
  const error = new Error(`judge ${kind}`) as JudgeStop;
  error.name = "JudgeStop";
  error.ladder = ladder;
  error.kind = kind;
  return error;
}

export function isJudgeStop(error: unknown): error is JudgeStop {
  return error instanceof Error && error.name === "JudgeStop" && "ladder" in error;
}

export interface FunnelContext {
  now: number;
  bench: Bench;
  /** Called only after the free cut. Must not be used to re-check data already in hand. */
  oneCall: (candidate: Candidate) => Promise<Candidate>;
  /** Called only after hard facts pass. One full battery per surviving candidate. */
  askJudge: (candidate: Candidate) => Promise<{ rank: number; accept: boolean; reason: BenchReason }>;
}

export interface FunnelResult {
  pick: FunnelSurvivor | null;
  rejections: Rejection[];
  stop: JudgeStop | null;
  /** How far each candidate got, for tests that assert the cheap check fires first. */
  calls: { oneCall: string[]; judge: string[] };
}

const WIDE_SPREAD_BPS = 50;
const MIN_AGE_MINUTES = 15;
const MIN_HOLDERS = 40;
const MAX_TOP10 = 0.35;

function freeCut(candidate: Candidate): BenchReason | null {
  if (candidate.bid == null || candidate.ask == null || candidate.bid <= 0 || candidate.ask <= 0) {
    return "missing_price";
  }
  if (candidate.ask < candidate.bid) return "crossed_book";
  if (!(candidate.volume > 0)) return "no_volume";
  if (candidate.spreadBps != null && candidate.spreadBps > WIDE_SPREAD_BPS) return "wide_spread";
  if (candidate.assetClass === "token" && candidate.ageMinutes < MIN_AGE_MINUTES) return "too_early";
  return null;
}

function hardFacts(candidate: Candidate): BenchReason | null {
  if (candidate.assetClass !== "token") return null;
  if (candidate.honeypot) return "honeypot";
  if (candidate.mintAuthorityOpen) return "mint_authority";
  if (!candidate.liquidityLocked) return "liquidity_unlocked";
  if (candidate.holders == null) return "one_call_failed";
  if (candidate.holders < MIN_HOLDERS) return "low_holders";
  if (candidate.top10Pct == null) return "one_call_failed";
  if (candidate.top10Pct >= MAX_TOP10) return "concentration";
  return null;
}

/**
 * Cheapest kill first: data already in hand, then one call, then hard facts, then the judge,
 * then a single pick. A stop from the judge ends the cycle. Nothing after a rejection is asked.
 */
export async function runFunnel(candidates: readonly Candidate[], ctx: FunnelContext): Promise<FunnelResult> {
  const rejections: Rejection[] = [];
  const calls = { oneCall: [] as string[], judge: [] as string[] };
  const survivors: FunnelSurvivor[] = [];

  const reject = (candidate: Candidate, check: string, reason: BenchReason): void => {
    const already = ctx.bench.blocked(candidate.id, ctx.now);
    if (!already && check !== "free.benched") ctx.bench.put(candidate.id, reason, ctx.now);
    const remaining = ctx.bench.remaining(candidate.id, ctx.now);
    const forever = remaining === Number.POSITIVE_INFINITY;
    rejections.push({
      candidateId: candidate.id,
      check,
      reason: check === "free.benched" ? (ctx.bench.reason(candidate.id) ?? reason) : reason,
      benchMs: remaining == null || forever ? null : remaining,
      benchForever: forever,
    });
  };

  for (const original of candidates) {
    if (ctx.bench.blocked(original.id, ctx.now)) {
      reject(original, "free.benched", ctx.bench.reason(original.id) ?? "wide_spread");
      continue;
    }
    const free = freeCut(original);
    if (free) {
      reject(original, `free.${free}`, free);
      continue;
    }

    let candidate = original;
    const holdersMissing = candidate.assetClass === "token" && (candidate.holders == null || candidate.top10Pct == null);
    if (holdersMissing) {
      calls.oneCall.push(candidate.id);
      try {
        candidate = await ctx.oneCall(candidate);
      } catch {
        reject(candidate, "one_call.failed", "one_call_failed");
        continue;
      }
    }

    const hard = hardFacts(candidate);
    if (hard) {
      reject(candidate, `hard.${hard}`, hard);
      continue;
    }

    calls.judge.push(candidate.id);
    try {
      const verdict = await ctx.askJudge(candidate);
      if (!verdict.accept) {
        reject(candidate, `jev.${verdict.reason}`, verdict.reason);
        continue;
      }
      survivors.push({ candidate, rank: verdict.rank });
    } catch (error) {
      if (isJudgeStop(error)) {
        return { pick: null, rejections, stop: error, calls };
      }
      reject(candidate, "jev.judge_unavailable", "judge_unavailable");
    }
  }

  if (survivors.length === 0) return { pick: null, rejections, stop: null, calls };
  survivors.sort((a, b) => b.rank - a.rank);
  const [pick, ...rest] = survivors;
  for (const loser of rest) {
    reject(loser.candidate, "final.not_selected", "not_selected");
  }
  return { pick: pick ?? null, rejections, stop: null, calls };
}
