import { Book, type BookSide } from "../book/book.js";
import type { Broker, OrderRequest } from "../broker/types.js";
import { verifyFill, verifyWorking } from "../broker/verify.js";
import { Bench, type BenchReason } from "../filter/bench.js";
import { isJudgeStop, judgeStop, runFunnel, type Candidate } from "../filter/funnel.js";
import { askWithLadder } from "../judge/ask.js";
import type { JudgeClient, JudgeResult } from "../judge/types.js";
import { EventLog } from "../logs/logger.js";
import type { TokenListing } from "../market/universe.js";
import { batteryFor, type BotKind } from "../questions/index.js";
import { decide, type Decision, type DeskAction, type PositionSide } from "../policy/decide.js";
import { expectedEdge } from "../policy/edge.js";
import {
  DEFAULT_LADDER,
  initialLadderState,
  volumeExit,
  RiskEngine,
  type LadderConfig,
  type Portfolio,
  type ProposedOrder,
  type RiskConfig,
  type VetoCode,
} from "../risk/index.js";
import { FEES, OUTCOME_HORIZON_BARS, PINNED_MODEL, RETURN_WINDOWS, START_EQUITY } from "../shared/constants.js";
import { tradeCost } from "../shared/fees.js";
import { gamblerState, houseState, spyState, withinTokenBudget, type Snapshot } from "../state/index.js";
import { buildSnapshot, type AccountView, type Bar, type RangeBand } from "../state/snapshot.js";
import { summarizeWallet } from "../state/wallet.js";
import { isFloatingAlias } from "../risk/engine.js";

export interface SessionOptions {
  mode: "shadow" | "paper";
  bot: BotKind;
  bars: readonly Bar[];
  market?: string;
  listings?: readonly TokenListing[];
  logDir: string;
  judge: JudgeClient;
  broker: Broker;
  decisionBudgetMs?: number;
  barIntervalMs?: number;
  startEquity?: number;
  horizonBars?: number;
  risk?: RiskConfig;
  ladder?: LadderConfig;
  secrets?: readonly string[];
  sleep?: (ms: number) => Promise<void>;
  /** Fixed band. When omitted, the band is frozen from bars known at the first decision. */
  range?: RangeBand;
}

export interface SessionResult {
  logFile: string;
  mode: "shadow" | "paper";
  bot: BotKind;
  decisions: number;
  fills: number;
  pnlAfterFees: number;
  vetoes: number;
  halted: boolean;
}

const ENTRY_ACTIONS = new Set<DeskAction>(["enter_long", "enter_short", "quote", "mirror_full", "mirror_partial"]);
const CLOSE_ACTIONS = new Set<DeskAction>(["exit", "kill", "pull_quotes", "pause"]);

/**
 * Code builds the state, the judge answers one battery, policy combines the answers,
 * risk can veto, and only paper mode calls the broker.
 */
export async function runSession(options: SessionOptions): Promise<SessionResult> {
  const mode = options.mode;
  const bot = options.bot;
  const bars = options.bars;
  const market = options.market ?? "SIM-USD";
  const horizon = options.horizonBars ?? OUTCOME_HORIZON_BARS;
  const budgetMs = options.decisionBudgetMs ?? 1_000;
  const intervalMs = options.barIntervalMs ?? inferInterval(bars);
  const startEquity = options.startEquity ?? START_EQUITY;
  const questions = batteryFor(bot);
  const log = await EventLog.open(options.logDir, options.secrets ?? []);
  const book = new Book();
  const bench = new Bench();
  const risk = new RiskEngine(options.risk);
  const ladderConfig = options.ladder ?? DEFAULT_LADDER;
  let ladder = initialLadderState();
  const listings = new Map((options.listings ?? []).map((listing) => [listing.id, listing]));
  if (bars.length < 2) throw new Error("A session needs at least two bars.");

  const lastDecision = Math.max(0, bars.length - horizon - 1);
  const firstDecision = Math.min(RETURN_WINDOWS.long, lastDecision);
  const range = options.range ?? freezeRange(bars, firstDecision);
  let peak = startEquity;
  let dayStart = startEquity;
  let decisions = 0;
  let fills = 0;
  let vetoes = 0;

  const pending: PendingOutcome[] = [];

  await log.write({
    type: "session_start",
    ts: bars[firstDecision]?.ts ?? 0,
    mode,
    bot,
    market,
    model: PINNED_MODEL,
    bars: bars.length,
  });

  const logVeto = async (code: string, detail: string, ts: number, vetoMarket: string): Promise<void> => {
    vetoes += 1;
    await log.write({ type: "veto", ts, code, detail, market: vetoMarket });
  };

  const portfolio = (): Portfolio => {
    const equity = markEquity();
    const notional = Math.abs(signedQty()) * (lastMid() ?? 0);
    return {
      equity,
      dayStartEquity: dayStart,
      notionalByMarket: notional > 0 ? { [marketOf()]: notional } : {},
      totalNotional: notional,
    };
  };

  const markEquity = (): number => {
    if (mode === "paper") return options.broker.equity();
    return startEquity;
  };

  const signedQty = (): number => {
    const open = book.current();
    if (!open || open.side === "working") return 0;
    return open.side === "long" ? open.qty : -open.qty;
  };

  const marketOf = (): string => book.current()?.market ?? market;

  const lastMid = (): number | null => {
    const open = book.current();
    return open ? open.price : null;
  };

  const account = (): AccountView => {
    const equity = markEquity();
    peak = Math.max(peak, equity);
    return {
      inventory: signedQty(),
      equity,
      peakEquity: peak,
      fillRate: null,
    };
  };

  const markBroker = (bar: Bar): void => {
    if (mode !== "paper") return;
    const open = book.current();
    if (open) {
      const listing = listings.get(open.market);
      if (listing) options.broker.mark(open.market, listing.bid, listing.ask, bar.ts);
      else options.broker.mark(open.market, bar.bid, bar.ask, bar.ts);
      return;
    }
    options.broker.mark(market, bar.bid, bar.ask, bar.ts);
  };

  const snapshotAt = (index: number): Snapshot => {
    const bar = bars[index];
    if (!bar) throw new Error(`Missing bar ${index}.`);
    markBroker(bar);
    return buildSnapshot({
      bars,
      decisionTs: bar.ts,
      market: marketOf(),
      account: account(),
      range,
      barIntervalMs: intervalMs,
      gasPerReplace: FEES.gas,
    });
  };

  const closeBook = async (reason: string, ts: number): Promise<void> => {
    const open = book.current();
    if (!open) return;
    if (mode === "shadow") {
      book.close();
      decisions += 1;
      await log.write({
        type: "decision",
        ts,
        mode,
        bot,
        action: reason,
        executed: false,
        hypothetical: true,
        reasons: [reason],
      });
      return;
    }
    const cancelled = await options.broker.cancelAll(open.market);
    await log.write({ type: "cancel", ts, ids: cancelled, reason });
    const result = await options.broker.flatten(open.market, reason);
    if (verifyFill(result)) {
      fills += 1;
      book.close();
      await log.write({ type: "fill", ...result, executed: true });
      await log.write({ type: "verify", ts, ok: true, orderId: result.orderId });
    } else if (result.status === "rejected" && result.reason === "flat") {
      book.close();
      await log.write({ type: "verify", ts, ok: true, orderId: result.orderId, reason: "flat" });
    } else {
      await log.write({
        type: "verify",
        ts,
        ok: false,
        reason: result.status === "rejected" ? result.reason : "unfilled",
      });
    }
    decisions += 1;
    await log.write({
      type: "decision",
      ts,
      mode,
      bot,
      action: reason,
      executed: !book.isOpen(),
      reasons: [reason],
    });
  };

  const remember = (index: number, decision: Decision, listingId?: string): void => {
    if (decision.probability == null || decision.question == null) return;
    const listing = listingId ? listings.get(listingId) : undefined;
    pending.push({
      barIndex: index,
      probability: decision.probability,
      question: decision.question,
      kind: outcomeKind(bot, decision),
      resolvesRug: listing?.resolvesRug ?? false,
      resolvesSkilled: listing?.resolvesSkilled ?? false,
    });
  };

  const resolvePending = async (index: number): Promise<void> => {
    const still: PendingOutcome[] = [];
    for (const item of pending) {
      const futureIndex = item.barIndex + horizon;
      if (futureIndex > index) {
        still.push(item);
        continue;
      }
      const thenBar = bars[item.barIndex];
      const laterBar = bars[futureIndex];
      if (!thenBar || !laterBar) continue;
      const outcome = labelOutcome(item, thenBar, laterBar, range);
      await log.write({
        type: "outcome",
        ts: laterBar.ts,
        probability: item.probability,
        outcome,
        question: item.question,
      });
    }
    pending.length = 0;
    pending.push(...still);
  };

  const consider = async (
    index: number,
    state: Record<string, unknown>,
    position: PositionSide,
    price: number,
    listingId?: string,
  ): Promise<{ result: JudgeResult; decision: Decision } | JudgeStopLike> => {
    if (!withinTokenBudget(state)) {
      await log.write({ type: "state_over_budget", ts: bars[index]?.ts ?? 0, tokens: "over" });
      return judgeStop("hold", "state_over_budget");
    }
    const bar = bars[index];
    const ts = bar?.ts ?? 0;
    await log.write({ type: "questions", ts, bot, state, questions });
    const asked = await askWithLadder(
      options.judge,
      { state, questions },
      budgetMs,
      ladder,
      ladderConfig,
      options.sleep,
    );
    ladder = asked.state;
    if (!asked.ok || !asked.result) {
      await log.write({
        type: "ladder",
        ts,
        kind: asked.kind ?? "error",
        action: asked.action?.type ?? "hold",
        reason: asked.action?.reason ?? asked.kind,
        attempts: asked.attempts,
      });
      const ladderType = asked.action?.type;
      if (ladderType === "flatten") return judgeStop("flatten", asked.kind ?? "down");
      if (ladderType === "halt") return judgeStop("halt", asked.kind ?? "error");
      return judgeStop("hold", asked.kind ?? "slow");
    }
    const judged = asked.result;
    await log.write({
      type: "answers",
      ts,
      bot,
      model: judged.model,
      answers: judged.answers,
      usage: judged.usage,
    });
    if (judged.model !== risk.config.pinnedModel || isFloatingAlias(judged.model)) {
      await logVeto(
        "model_version",
        `Response model "${judged.model}" is not ${risk.config.pinnedModel}.`,
        ts,
        market,
      );
      return judgeStop("hold", "model_version");
    }
    const decision = decide({ bot, position, equity: markEquity(), price, answers: judged.answers });
    remember(index, decision, listingId);
    return { result: judged, decision };
  };

  for (let index = firstDecision; index <= lastDecision; index++) {
    const bar = bars[index];
    if (!bar) continue;
    await resolvePending(index);
    const snap = snapshotAt(index);
    await log.write({ type: "snapshot", ts: bar.ts, snapshot: snap });
    const wasHalted = risk.halted;
    risk.observe(markEquity(), dayStart, bar.ts);
    if (!wasHalted && risk.halted) {
      const last = risk.events[risk.events.length - 1];
      if (last) await logVeto(last.code, last.detail, bar.ts, last.market);
    }

    const vol = volumeExit({
      volume6h: snap.volume6h,
      volume24h: snap.volume24h,
      dataStopped: snap.dataStopped,
      priorDataRetries: risk.dataRetries,
    });
    risk.dataRetries = vol.retries;
    if (book.isOpen() && vol.close) {
      await log.write({ type: "exit_on_number", ts: bar.ts, reason: vol.reason });
      await closeBook(vol.reason, bar.ts);
      continue;
    }

    if (book.isOpen()) {
      await log.write({ type: "cycle", ts: bar.ts, phase: "manage" });
      const open = book.current();
      if (!open) continue;
      const price = open.side === "short" ? bar.ask : bar.bid;
      const state = stateFor(bot, snap, listings.get(open.market));
      const judged = await consider(index, state, bookSide(open.side), price > 0 ? price : open.price, open.market);
      if (isJudgeStop(judged)) {
        await applyStop(judged, bar.ts);
        continue;
      }
      if (CLOSE_ACTIONS.has(judged.decision.action)) {
        await closeBook(judged.decision.action, bar.ts);
      } else {
        decisions += 1;
        await log.write({
          type: "decision",
          ts: bar.ts,
          mode,
          bot,
          action: judged.decision.action,
          qty: 0,
          notional: 0,
          reasons: judged.decision.reasons,
          combined: judged.decision.combined,
          probability: judged.decision.probability,
          question: judged.decision.question,
          executed: false,
        });
      }
      continue;
    }

    if (risk.halted) {
      await log.write({ type: "cycle", ts: bar.ts, phase: "halted" });
      continue;
    }

    await log.write({ type: "cycle", ts: bar.ts, phase: "scan" });
    const judged = new Map<string, { result: JudgeResult; decision: Decision }>();
    const candidates =
      bot === "spy" ? spyCandidates(bar.ts, bars[0]?.ts ?? bar.ts) : [marketCandidate(snap, bot)];
    const funnel = await runFunnel(candidates, {
      now: bar.ts,
      bench,
      oneCall: async (candidate) => enrich(candidate),
      askJudge: async (candidate) => {
        const price = candidate.ask ?? candidate.bid ?? 0;
        const result = await consider(index, candidate.judgeState, "flat", price, candidate.id);
        if (isJudgeStop(result)) throw result;
        judged.set(candidate.id, result);
        const reason = benchReason(result.decision);
        return {
          accept: ENTRY_ACTIONS.has(result.decision.action),
          rank: result.decision.combined ?? 0,
          reason,
        };
      },
    });
    for (const rejection of funnel.rejections) {
      await log.write({ type: "rejection", ts: bar.ts, ...rejection });
    }
    if (funnel.stop) {
      await applyStop(funnel.stop, bar.ts);
      continue;
    }
    const pickedId = funnel.pick?.candidate.id;
    for (const [id, item] of judged) {
      if (id === pickedId && ENTRY_ACTIONS.has(item.decision.action)) continue;
      decisions += 1;
      await log.write({
        type: "decision",
        ts: bar.ts,
        mode,
        bot,
        action: item.decision.action,
        qty: 0,
        notional: 0,
        reasons: item.decision.reasons,
        combined: item.decision.combined,
        probability: item.decision.probability,
        question: item.decision.question,
        executed: false,
      });
    }
    if (!funnel.pick) continue;
    const picked = judged.get(funnel.pick.candidate.id);
    if (!picked || !ENTRY_ACTIONS.has(picked.decision.action)) continue;
    await take(index, funnel.pick.candidate, picked.decision, snap, picked.result.model);
  }

  await resolvePending(bars.length - 1);
  const pnlAfterFees = mode === "paper" ? options.broker.equity() - startEquity : 0;
  await log.write({
    type: "session_end",
    ts: bars[bars.length - 1]?.ts ?? 0,
    mode,
    bot,
    pnlAfterFees,
    halted: risk.halted,
    open: book.isOpen(),
  });
  await log.flush();
  return {
    logFile: log.file,
    mode,
    bot,
    decisions,
    fills,
    pnlAfterFees,
    vetoes,
    halted: risk.halted,
  };

  async function applyStop(stop: ReturnType<typeof judgeStop>, ts: number): Promise<void> {
    if (stop.ladder === "flatten") {
      if (book.isOpen()) await closeBook("flatten", ts);
      else {
        if (mode === "paper") await options.broker.cancelAll();
        await log.write({ type: "ladder", ts, action: "flatten", reason: stop.kind, executed: mode === "paper" });
      }
      return;
    }
    if (stop.ladder === "halt") {
      risk.halt("repeated_errors");
      await log.write({
        type: "halt",
        ts,
        reason: "repeated_errors",
        message: "Judge errors repeated. The desk is halted and will not open a new position.",
      });
    }
    decisions += 1;
    await log.write({
      type: "decision",
      ts,
      mode,
      bot,
      action: "hold",
      executed: false,
      reasons: [stop.kind],
    });
  }

  async function take(
    index: number,
    candidate: Candidate,
    decision: Decision,
    snap: Snapshot,
    model: string,
  ): Promise<void> {
    const bar = bars[index];
    if (!bar) return;
    const side: "buy" | "sell" = decision.action === "enter_short" ? "sell" : "buy";
    const limit = decision.action === "quote";
    const bid = candidate.bid ?? bar.bid;
    const ask = candidate.ask ?? bar.ask;
    if (mode === "paper") options.broker.mark(candidate.market, bid, ask, bar.ts);
    const touch = side === "buy" ? ask : bid;
    const limitPrice = limit ? bid * 0.99 : undefined;
    const price = limit ? (limitPrice ?? touch) : touch;
    const order: OrderRequest = {
      market: candidate.market,
      side,
      qty: decision.qty,
      type: limit ? "limit" : "market",
      limitPrice,
      reason: decision.action,
    };
    const listing = listings.get(candidate.id);
    const winRate = listing ? summarizeWallet(listing.trades).winRate : null;
    const cost = tradeCost(decision.notional);
    const proposed: ProposedOrder = {
      market: candidate.market,
      notional: decision.notional,
      reducesRisk: false,
      expectedEdge: expectedEdge(bot, snap, decision.notional, winRate),
      feeEstimate: cost.fee,
      gasEstimate: cost.gas,
      model,
      mid: snap.mid,
      rangeLow: range.low,
      rangeHigh: range.high,
      equity: markEquity(),
    };
    const veto = risk.check(proposed, portfolio(), bar.ts);
    if (veto) {
      await logVeto(veto.code, veto.detail, bar.ts, candidate.market);
      const reason = benchForVeto(veto.code);
      if (reason) bench.put(candidate.id, reason, bar.ts);
      decisions += 1;
      await log.write({
        type: "decision",
        ts: bar.ts,
        mode,
        bot,
        action: decision.action,
        qty: decision.qty,
        notional: decision.notional,
        reasons: decision.reasons,
        combined: decision.combined,
        probability: decision.probability,
        question: decision.question,
        executed: false,
        blockedBy: veto.code,
      });
      return;
    }
    if (mode === "shadow") {
      book.open({
        market: candidate.market,
        side: limit ? "working" : side === "buy" ? "long" : "short",
        qty: decision.qty,
        price,
        hypothetical: true,
        openedAt: bar.ts,
        orderId: null,
      });
      decisions += 1;
      await log.write({
        type: "decision",
        ts: bar.ts,
        mode,
        bot,
        action: decision.action,
        qty: decision.qty,
        notional: decision.notional,
        reasons: decision.reasons,
        combined: decision.combined,
        probability: decision.probability,
        question: decision.question,
        executed: false,
        hypothetical: true,
      });
      return;
    }
    const submitted = await options.broker.submit(order);
    if (verifyFill(submitted)) {
      fills += 1;
      book.open({
        market: candidate.market,
        side: side === "buy" ? "long" : "short",
        qty: submitted.qty,
        price: submitted.price,
        hypothetical: false,
        openedAt: bar.ts,
        orderId: submitted.orderId,
      });
      await log.write({ type: "fill", ...submitted });
      await log.write({ type: "verify", ts: bar.ts, ok: true, orderId: submitted.orderId });
    } else if (verifyWorking(submitted)) {
      book.open({
        market: candidate.market,
        side: "working",
        qty: submitted.qty,
        price: submitted.limitPrice,
        hypothetical: false,
        openedAt: bar.ts,
        orderId: submitted.orderId,
      });
      await log.write({ type: "working", ...submitted });
      await log.write({ type: "verify", ts: bar.ts, ok: true, orderId: submitted.orderId });
    } else {
      await log.write({
        type: "verify",
        ts: bar.ts,
        ok: false,
        reason: submitted.status === "rejected" ? submitted.reason : "unfilled",
      });
    }
    decisions += 1;
    await log.write({
      type: "decision",
      ts: bar.ts,
      mode,
      bot,
      action: decision.action,
      qty: decision.qty,
      notional: decision.notional,
      reasons: decision.reasons,
      combined: decision.combined,
      probability: decision.probability,
      question: decision.question,
      executed: book.isOpen(),
    });
  }

  function enrich(candidate: Candidate): Candidate {
    const listing = listings.get(candidate.id);
    if (!listing) return candidate;
    return {
      ...candidate,
      holders: candidate.holders ?? listing.chainHolders,
      top10Pct: candidate.top10Pct ?? listing.chainTop10,
    };
  }

  function spyCandidates(now: number, startTs: number): Candidate[] {
    const ageMinutes = (now - startTs) / 60_000;
    return [...listings.values()].map((listing) => {
      const summary = summarizeWallet(listing.trades);
      const state = spyState({
        summary,
        moveNotional: listing.moveNotional,
        holderConcentration: listing.top10Pct,
        mintAuthorityOpen: listing.mintAuthorityOpen,
        liquidityLocked: listing.liquidityLocked,
      });
      return {
        id: listing.id,
        market: listing.id,
        assetClass: "token" as const,
        bid: listing.bid,
        ask: listing.ask,
        volume: listing.volume,
        spreadBps: listing.spreadBps,
        ageMinutes: listing.ageMinutes + ageMinutes,
        holders: listing.holders,
        top10Pct: listing.top10Pct,
        honeypot: listing.honeypot,
        mintAuthorityOpen: listing.mintAuthorityOpen,
        liquidityLocked: listing.liquidityLocked,
        judgeState: state,
      };
    });
  }

  function marketCandidate(snap: Snapshot, kind: BotKind): Candidate {
    const state = kind === "house" ? houseState(snap) : gamblerState(snap);
    const bar = bars.find((item) => item.ts === snap.asOf);
    return {
      id: snap.market,
      market: snap.market,
      assetClass: "book",
      bid: bar?.bid ?? null,
      ask: bar?.ask ?? null,
      volume: snap.volume6h ?? 0,
      spreadBps: snap.spreadBps,
      ageMinutes: 10_000,
      holders: null,
      top10Pct: null,
      honeypot: false,
      mintAuthorityOpen: false,
      liquidityLocked: true,
      judgeState: state,
    };
  }
}

type JudgeStopLike = ReturnType<typeof judgeStop>;

interface PendingOutcome {
  barIndex: number;
  probability: number;
  question: string;
  kind: "up" | "down" | "breakout" | "rug" | "skill";
  resolvesRug: boolean;
  resolvesSkilled: boolean;
}

function stateFor(bot: BotKind, snap: Snapshot, listing: TokenListing | undefined): Record<string, unknown> {
  if (bot === "house") return houseState(snap);
  if (bot === "spy" && listing) {
    return spyState({
      summary: summarizeWallet(listing.trades),
      moveNotional: listing.moveNotional,
      holderConcentration: listing.top10Pct,
      mintAuthorityOpen: listing.mintAuthorityOpen,
      liquidityLocked: listing.liquidityLocked,
    });
  }
  return gamblerState(snap);
}

function bookSide(side: BookSide): PositionSide {
  return side;
}

function outcomeKind(bot: BotKind, decision: Decision): PendingOutcome["kind"] {
  if (decision.question === "rug") return "rug";
  if (decision.question === "wallet_record") return "skill";
  if (bot === "house" || decision.question === "range_state") return "breakout";
  if (decision.action === "enter_short") return "down";
  return "up";
}

function labelOutcome(item: PendingOutcome, thenBar: Bar, laterBar: Bar, range: RangeBand): 0 | 1 {
  if (item.kind === "rug") return item.resolvesRug ? 1 : 0;
  if (item.kind === "skill") return item.resolvesSkilled ? 1 : 0;
  const start = (thenBar.bid + thenBar.ask) / 2;
  const end = (laterBar.bid + laterBar.ask) / 2;
  if (!(start > 0) || !(end > 0)) return 0;
  if (item.kind === "breakout") return end < range.low || end > range.high ? 1 : 0;
  const change = end / start - 1;
  if (item.kind === "down") return change < 0 ? 1 : 0;
  return change > 0 ? 1 : 0;
}

function benchReason(decision: Decision): BenchReason {
  if (decision.reasons.includes("rug")) return "jev_rug";
  if (decision.reasons.includes("not_skilled")) return "jev_unskilled";
  return "jev_skip";
}

function benchForVeto(code: VetoCode): BenchReason | null {
  switch (code) {
    case "economics":
      return "economics";
    case "range_guard":
      return "range_guard";
    case "max_position_market":
    case "max_position_total":
      return "max_position";
    case "leverage_cap":
      return "leverage";
    default:
      return null;
  }
}

function freezeRange(bars: readonly Bar[], firstIndex: number): RangeBand {
  const mids: number[] = [];
  for (let i = 0; i <= firstIndex && i < bars.length; i++) {
    const bar = bars[i];
    if (!bar || bar.bid <= 0 || bar.ask <= 0) continue;
    mids.push((bar.bid + bar.ask) / 2);
  }
  if (mids.length === 0) return { low: 0, high: 1 };
  const low = Math.min(...mids);
  const high = Math.max(...mids);
  return { low: low * 0.85, high: high * 1.15 };
}

function inferInterval(bars: readonly Bar[]): number {
  if (bars.length < 2) return 60_000;
  const first = bars[0];
  const second = bars[1];
  if (!first || !second) return 60_000;
  return Math.max(1, second.ts - first.ts);
}
