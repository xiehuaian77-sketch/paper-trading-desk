import type { PastTrade } from "../state/wallet.js";

export interface TokenListing {
  id: string;
  market: string;
  honeypot: boolean;
  mintAuthorityOpen: boolean;
  liquidityLocked: boolean;
  /** Null when the desk has not fetched holders yet. */
  holders: number | null;
  /** Revealed by the one-call stage. Not copied onto the candidate beforehand. */
  chainHolders: number;
  top10Pct: number | null;
  chainTop10: number;
  ageMinutes: number;
  spreadBps: number;
  volume: number;
  bid: number;
  ask: number;
  trades: PastTrade[];
  moveNotional: number;
  /**
   * Future labels for calibration. The judge state is built without these fields.
   * `resolvesRug` is whether the token later rugs. `resolvesSkilled` is whether the
   * wallet's record was skill. Neither is shown to the judge.
   */
  resolvesRug: boolean;
  resolvesSkilled?: boolean;
}

function steady(pnl: number, early: boolean): PastTrade {
  return { pnl, holdMin: 40, notional: 250, early };
}

function uneven(pnl: number, notional: number): PastTrade {
  return { pnl, holdMin: 15, notional, early: false };
}

/** A fixed board. The filter's job is to kill most of it before the judge is asked. */
export function spyUniverse(): TokenListing[] {
  return [
    {
      id: "wide-book",
      market: "WIDE",
      honeypot: false,
      mintAuthorityOpen: false,
      liquidityLocked: true,
      holders: 200,
      chainHolders: 200,
      top10Pct: 0.1,
      chainTop10: 0.1,
      ageMinutes: 400,
      spreadBps: 80,
      volume: 500,
      bid: 1,
      ask: 1.008,
      trades: [steady(10, false)],
      moveNotional: 250,
      resolvesRug: false,
    },
    {
      id: "quiet",
      market: "QUIET",
      honeypot: false,
      mintAuthorityOpen: false,
      liquidityLocked: true,
      holders: 200,
      chainHolders: 200,
      top10Pct: 0.1,
      chainTop10: 0.1,
      ageMinutes: 400,
      spreadBps: 10,
      volume: 0,
      bid: 1,
      ask: 1.001,
      trades: [steady(10, false)],
      moveNotional: 250,
      resolvesRug: false,
    },
    {
      id: "too-young",
      market: "YOUNG",
      honeypot: false,
      mintAuthorityOpen: false,
      liquidityLocked: true,
      holders: 80,
      chainHolders: 80,
      top10Pct: 0.12,
      chainTop10: 0.12,
      ageMinutes: 4,
      spreadBps: 12,
      volume: 800,
      bid: 1,
      ask: 1.0012,
      trades: [steady(5, true)],
      moveNotional: 250,
      resolvesRug: false,
    },
    {
      id: "honeypot",
      market: "HONEY",
      honeypot: true,
      mintAuthorityOpen: false,
      liquidityLocked: true,
      holders: 300,
      chainHolders: 300,
      top10Pct: 0.2,
      chainTop10: 0.2,
      ageMinutes: 200,
      spreadBps: 10,
      volume: 2_000,
      bid: 1,
      ask: 1.001,
      trades: [steady(30, true), steady(20, true), steady(15, true)],
      moveNotional: 250,
      resolvesRug: true,
    },
    {
      id: "open-mint",
      market: "MINT",
      honeypot: false,
      mintAuthorityOpen: true,
      liquidityLocked: true,
      holders: 120,
      chainHolders: 120,
      top10Pct: 0.15,
      chainTop10: 0.15,
      ageMinutes: 300,
      spreadBps: 10,
      volume: 900,
      bid: 1,
      ask: 1.001,
      trades: [steady(8, false)],
      moveNotional: 250,
      resolvesRug: true,
    },
    {
      id: "unlocked",
      market: "UNLOCKED",
      honeypot: false,
      mintAuthorityOpen: false,
      liquidityLocked: false,
      holders: 150,
      chainHolders: 150,
      top10Pct: 0.18,
      chainTop10: 0.18,
      ageMinutes: 300,
      spreadBps: 11,
      volume: 900,
      bid: 1,
      ask: 1.0011,
      trades: [steady(8, false)],
      moveNotional: 250,
      resolvesRug: true,
    },
    {
      id: "thin-holders",
      market: "THIN",
      honeypot: false,
      mintAuthorityOpen: false,
      liquidityLocked: true,
      holders: null,
      chainHolders: 12,
      top10Pct: null,
      chainTop10: 0.22,
      ageMinutes: 180,
      spreadBps: 14,
      volume: 700,
      bid: 1,
      ask: 1.0014,
      trades: [steady(4, false)],
      moveNotional: 250,
      resolvesRug: false,
    },
    {
      id: "concentrated",
      market: "CONC",
      honeypot: false,
      mintAuthorityOpen: false,
      liquidityLocked: true,
      holders: 90,
      chainHolders: 90,
      top10Pct: 0.52,
      chainTop10: 0.52,
      ageMinutes: 240,
      spreadBps: 12,
      volume: 1_100,
      bid: 1,
      ask: 1.0012,
      trades: [steady(12, true)],
      moveNotional: 250,
      resolvesRug: true,
    },
    {
      id: "lucky-wallet",
      market: "LUCKY",
      honeypot: false,
      mintAuthorityOpen: false,
      liquidityLocked: true,
      holders: 220,
      chainHolders: 220,
      top10Pct: 0.11,
      chainTop10: 0.11,
      ageMinutes: 500,
      spreadBps: 9,
      volume: 1_500,
      bid: 1,
      ask: 1.0009,
      trades: [uneven(40, 10), uneven(30, 800), uneven(-5, 15), uneven(20, 600), uneven(12, 20)],
      moveNotional: 400,
      resolvesRug: false,
    },
    {
      id: "skilled-wallet",
      market: "SKILLED",
      honeypot: false,
      mintAuthorityOpen: false,
      liquidityLocked: true,
      holders: 480,
      chainHolders: 480,
      top10Pct: 0.12,
      chainTop10: 0.12,
      ageMinutes: 2_000,
      spreadBps: 8,
      volume: 3_000,
      bid: 1,
      ask: 1.0008,
      trades: [
        steady(12, true),
        steady(-4, false),
        steady(9, true),
        steady(7, true),
        steady(-2, false),
        steady(11, false),
        steady(6, true),
        steady(8, false),
        steady(-3, false),
        steady(10, true),
      ],
      moveNotional: 250,
      resolvesRug: false,
      resolvesSkilled: true,
    },
  ];
}
