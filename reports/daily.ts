import type { LogEvent } from "../logs/logger.js";

export interface VetoRecord {
  code: string;
  detail: string;
  market: string;
  ts: number;
}

export interface DailySummary {
  mode: string | null;
  bot: string | null;
  decisions: number;
  trades: number;
  pnlAfterFees: number;
  vetoes: VetoRecord[];
}

/** Decisions, verified fills, mark-to-market pnl after fees, and every veto that fired. */
export function dailySummary(events: readonly LogEvent[]): DailySummary {
  const start = events.find((event) => event.type === "session_start");
  const end = [...events].reverse().find((event) => event.type === "session_end");
  const pnl = typeof end?.pnlAfterFees === "number" ? end.pnlAfterFees : 0;
  const vetoes: VetoRecord[] = [];
  for (const event of events) {
    if (event.type !== "veto") continue;
    vetoes.push({
      code: typeof event.code === "string" ? event.code : "unknown",
      detail: typeof event.detail === "string" ? event.detail : "",
      market: typeof event.market === "string" ? event.market : "",
      ts: typeof event.ts === "number" ? event.ts : 0,
    });
  }
  return {
    mode: typeof start?.mode === "string" ? start.mode : null,
    bot: typeof start?.bot === "string" ? start.bot : null,
    decisions: events.filter((event) => event.type === "decision").length,
    trades: events.filter((event) => event.type === "fill").length,
    pnlAfterFees: pnl,
    vetoes,
  };
}

export function formatDaily(summary: DailySummary): string {
  const lines = [
    "Daily summary",
    `mode: ${summary.mode ?? "unknown"}`,
    `bot: ${summary.bot ?? "unknown"}`,
    `decisions: ${summary.decisions}`,
    `trades: ${summary.trades}`,
    `pnl after fees: ${summary.pnlAfterFees.toFixed(2)}`,
    `vetoes: ${summary.vetoes.length}`,
  ];
  if (summary.vetoes.length === 0) {
    lines.push("no risk vetoes fired");
  } else {
    for (const veto of summary.vetoes) {
      lines.push(`- ${veto.code} ${veto.market} ${veto.detail}`);
    }
  }
  return lines.join("\n");
}
