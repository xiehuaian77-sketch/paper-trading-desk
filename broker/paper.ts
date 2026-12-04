import { FEES } from "../shared/constants.js";
import { tradeCost } from "../shared/fees.js";
import type { Broker, BrokerPosition, OrderRequest, SubmitResult } from "./types.js";

interface Lot {
  market: string;
  qty: number;
  avgPrice: number;
}

interface Quote {
  bid: number;
  ask: number;
  ts: number;
}

interface Resting {
  orderId: string;
  market: string;
  side: "buy" | "sell";
  qty: number;
  limitPrice: number;
  reason: string;
  ts: number;
}

let orderSeq = 0;

function nextId(): string {
  orderSeq += 1;
  return `paper-${orderSeq}`;
}

/**
 * Cash account that fills against the last marked quote.
 * Buys pay the ask, sells hit the bid. Limits rest until price crosses or they are pulled.
 */
export class PaperBroker implements Broker {
  cashBalance: number;
  private readonly lots = new Map<string, Lot>();
  private readonly quotes = new Map<string, Quote>();
  private readonly resting: Resting[] = [];
  readonly fills: Extract<SubmitResult, { status: "filled" }>[] = [];

  constructor(startingCash = 10_000) {
    this.cashBalance = startingCash;
  }

  mark(market: string, bid: number, ask: number, ts: number): void {
    this.quotes.set(market, { bid, ask, ts });
    this.matchResting();
  }

  position(market: string): BrokerPosition | null {
    const lot = this.lots.get(market);
    if (!lot || lot.qty === 0) return null;
    return { market, qty: lot.qty, avgPrice: lot.avgPrice };
  }

  cash(): number {
    return this.cashBalance;
  }

  equity(): number {
    let mark = this.cashBalance;
    for (const lot of this.lots.values()) {
      const quote = this.quotes.get(lot.market);
      if (!quote) continue;
      if (lot.qty > 0) mark += lot.qty * quote.bid;
      else if (lot.qty < 0) mark += lot.qty * quote.ask;
    }
    return mark;
  }

  grossNotional(): number {
    let total = 0;
    for (const lot of this.lots.values()) {
      const quote = this.quotes.get(lot.market);
      const px = quote ? (quote.bid + quote.ask) / 2 : lot.avgPrice;
      total += Math.abs(lot.qty) * px;
    }
    return total;
  }

  async submit(order: OrderRequest): Promise<SubmitResult> {
    if (!(order.qty > 0)) {
      return { status: "rejected", market: order.market, reason: "qty", orderId: nextId(), ts: this.now(order.market) };
    }
    const quote = this.quotes.get(order.market);
    if (!quote || !(quote.bid > 0) || !(quote.ask > 0) || quote.ask < quote.bid) {
      return {
        status: "rejected",
        market: order.market,
        reason: "no_quote",
        orderId: nextId(),
        ts: quote?.ts ?? 0,
      };
    }
    if (order.type === "limit") {
      if (!(order.limitPrice && order.limitPrice > 0)) {
        return { status: "rejected", market: order.market, reason: "limit", orderId: nextId(), ts: quote.ts };
      }
      const marketable = order.side === "buy" ? order.limitPrice >= quote.ask : order.limitPrice <= quote.bid;
      if (!marketable) {
        const working: Resting = {
          orderId: nextId(),
          market: order.market,
          side: order.side,
          qty: order.qty,
          limitPrice: order.limitPrice,
          reason: order.reason,
          ts: quote.ts,
        };
        this.resting.push(working);
        return {
          status: "working",
          market: order.market,
          side: order.side,
          qty: order.qty,
          limitPrice: order.limitPrice,
          orderId: working.orderId,
          ts: quote.ts,
          reason: order.reason,
        };
      }
    }
    return this.fillAtTouch(order, quote);
  }

  async cancelAll(market?: string): Promise<string[]> {
    const kept: Resting[] = [];
    const cancelled: string[] = [];
    for (const order of this.resting) {
      if (market == null || order.market === market) cancelled.push(order.orderId);
      else kept.push(order);
    }
    this.resting.length = 0;
    this.resting.push(...kept);
    return cancelled;
  }

  async flatten(market: string, reason: string): Promise<SubmitResult> {
    await this.cancelAll(market);
    const lot = this.lots.get(market);
    if (!lot || lot.qty === 0) {
      return { status: "rejected", market, reason: "flat", orderId: nextId(), ts: this.now(market) };
    }
    return this.submit({
      market,
      side: lot.qty > 0 ? "sell" : "buy",
      qty: Math.abs(lot.qty),
      type: "market",
      reason,
    });
  }

  private now(market: string): number {
    return this.quotes.get(market)?.ts ?? 0;
  }

  private fillAtTouch(order: OrderRequest, quote: Quote): SubmitResult {
    const price = order.side === "buy" ? quote.ask : quote.bid;
    const notional = price * order.qty;
    const cost = tradeCost(notional, FEES);
    if (order.side === "buy") this.cashBalance -= notional + cost.total;
    else this.cashBalance += notional - cost.total;
    this.applyLot(order.market, order.side === "buy" ? order.qty : -order.qty, price);
    const fill: Extract<SubmitResult, { status: "filled" }> = {
      status: "filled",
      market: order.market,
      side: order.side,
      qty: order.qty,
      price,
      fee: cost.fee,
      gas: cost.gas,
      orderId: nextId(),
      ts: quote.ts,
      reason: order.reason,
    };
    this.fills.push(fill);
    return fill;
  }

  private applyLot(market: string, signedQty: number, price: number): void {
    const current = this.lots.get(market) ?? { market, qty: 0, avgPrice: 0 };
    const next = current.qty + signedQty;
    if (next === 0) {
      this.lots.delete(market);
      return;
    }
    const sameDirection = current.qty === 0 || Math.sign(current.qty) === Math.sign(signedQty);
    const avgPrice = sameDirection
      ? (Math.abs(current.qty) * current.avgPrice + Math.abs(signedQty) * price) / Math.abs(next)
      : current.avgPrice;
    this.lots.set(market, { market, qty: next, avgPrice });
  }

  private matchResting(): void {
    const still: Resting[] = [];
    for (const order of this.resting) {
      const quote = this.quotes.get(order.market);
      if (!quote) {
        still.push(order);
        continue;
      }
      const crossed = order.side === "buy" ? quote.ask <= order.limitPrice : quote.bid >= order.limitPrice;
      if (!crossed) {
        still.push(order);
        continue;
      }
      this.fillAtTouch(
        { market: order.market, side: order.side, qty: order.qty, type: "market", reason: order.reason },
        quote,
      );
    }
    this.resting.length = 0;
    this.resting.push(...still);
  }
}
