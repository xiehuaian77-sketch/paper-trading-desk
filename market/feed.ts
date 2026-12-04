import { readFile } from "node:fs/promises";
import { DEFAULT_BAR_INTERVAL_MS, OUTCOME_HORIZON_BARS, RETURN_WINDOWS } from "../shared/constants.js";
import type { Bar } from "../state/snapshot.js";

export interface GenerateBarsOptions {
  seed: number;
  count: number;
  startTs?: number;
  intervalMs?: number;
  startPrice?: number;
  spreadBps?: number;
  /** Index at which the drift flips. Bars before it trend up. */
  reversalAt?: number;
}

/** Deterministic generator. Same seed, same tape. No exchange and no credentials. */
export function generateBars(options: GenerateBarsOptions): Bar[] {
  const intervalMs = options.intervalMs ?? DEFAULT_BAR_INTERVAL_MS;
  const startTs = options.startTs ?? 1_700_000_000_000;
  const spreadBps = options.spreadBps ?? 8;
  const reversalAt = options.reversalAt ?? options.count + 1;
  let price = options.startPrice ?? 100;
  const random = mulberry32(options.seed);
  const bars: Bar[] = [];
  for (let i = 0; i < options.count; i++) {
    const drift = i >= reversalAt ? -0.004 : 0.0012;
    const shock = (random() - 0.5) * 0.0004;
    price *= Math.exp(drift + shock);
    const spread = price * (spreadBps / 10_000);
    const up = drift + shock >= 0;
    bars.push({
      ts: startTs + i * intervalMs,
      bid: price - spread / 2,
      ask: price + spread / 2,
      bidSize: up ? 8 : 2,
      askSize: up ? 2 : 8,
      volume: 1_000,
      funding: 0.0001,
    });
  }
  return bars;
}

export function buildSessionBars(options: {
  seed: number;
  tradable: number;
  spreadBps?: number;
  intervalMs?: number;
}): Bar[] {
  const warmup = RETURN_WINDOWS.long;
  const count = warmup + options.tradable + OUTCOME_HORIZON_BARS;
  return generateBars({
    seed: options.seed,
    count,
    intervalMs: options.intervalMs,
    spreadBps: options.spreadBps,
    reversalAt: warmup + Math.floor(options.tradable * 0.55),
  });
}

export async function loadBars(file: string): Promise<Bar[]> {
  const parsed = JSON.parse(await readFile(file, "utf8")) as unknown;
  if (!Array.isArray(parsed)) throw new Error("Fixture must be a JSON array of bars.");
  return parsed.map((row, index) => {
    if (!row || typeof row !== "object") throw new Error(`Bar ${index} is not an object.`);
    const bar = row as Partial<Bar>;
    if (
      typeof bar.ts !== "number" ||
      typeof bar.bid !== "number" ||
      typeof bar.ask !== "number" ||
      typeof bar.bidSize !== "number" ||
      typeof bar.askSize !== "number" ||
      typeof bar.volume !== "number"
    ) {
      throw new Error(`Bar ${index} is missing a numeric field.`);
    }
    return {
      ts: bar.ts,
      bid: bar.bid,
      ask: bar.ask,
      bidSize: bar.bidSize,
      askSize: bar.askSize,
      volume: bar.volume,
      funding: bar.funding ?? null,
    };
  });
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
