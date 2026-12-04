import type { LogEvent } from "../logs/logger.js";

export interface OutcomeRow {
  probability: number;
  outcome: 0 | 1;
  question?: string;
}

export interface ReliabilityBucket {
  lo: number;
  hi: number;
  count: number;
  meanPredicted: number | null;
  actualRate: number | null;
}

export interface CalibrationReport {
  rows: number;
  brier: number | null;
  buckets: ReliabilityBucket[];
  byQuestion: { question: string; rows: number; brier: number | null }[];
}

export function outcomeRows(events: readonly LogEvent[]): OutcomeRow[] {
  const rows: OutcomeRow[] = [];
  for (const event of events) {
    if (event.type !== "outcome") continue;
    if (typeof event.probability !== "number" || (event.outcome !== 0 && event.outcome !== 1)) continue;
    rows.push({
      probability: event.probability,
      outcome: event.outcome,
      question: typeof event.question === "string" ? event.question : undefined,
    });
  }
  return rows;
}

/** Mean squared error of predicted probability against a 0/1 outcome. */
export function brierScore(rows: readonly OutcomeRow[]): number | null {
  if (rows.length === 0) return null;
  let total = 0;
  for (const row of rows) total += (row.probability - row.outcome) ** 2;
  return total / rows.length;
}

export function reliabilityBuckets(rows: readonly OutcomeRow[], width = 0.1): ReliabilityBucket[] {
  const count = Math.round(1 / width);
  const bins = Array.from({ length: count }, (_, index) => ({
    lo: index * width,
    hi: index === count - 1 ? 1 : (index + 1) * width,
    n: 0,
    probability: 0,
    outcome: 0,
  }));
  for (const row of rows) {
    let index = Math.floor(row.probability / width);
    if (index < 0) index = 0;
    if (index >= count) index = count - 1;
    const bin = bins[index];
    if (!bin) continue;
    bin.n += 1;
    bin.probability += row.probability;
    bin.outcome += row.outcome;
  }
  return bins.map((bin) => ({
    lo: round3(bin.lo),
    hi: round3(bin.hi),
    count: bin.n,
    meanPredicted: bin.n === 0 ? null : bin.probability / bin.n,
    actualRate: bin.n === 0 ? null : bin.outcome / bin.n,
  }));
}

export function calibrationReport(events: readonly LogEvent[]): CalibrationReport {
  const rows = outcomeRows(events);
  const questions = [...new Set(rows.map((row) => row.question ?? "unspecified"))];
  return {
    rows: rows.length,
    brier: brierScore(rows),
    buckets: reliabilityBuckets(rows),
    byQuestion: questions.map((question) => {
      const subset = rows.filter((row) => (row.question ?? "unspecified") === question);
      return { question, rows: subset.length, brier: brierScore(subset) };
    }),
  };
}

export function formatCalibration(report: CalibrationReport): string {
  const lines = [
    "Calibration",
    `rows: ${report.rows}`,
    `brier: ${report.brier == null ? "n/a" : report.brier.toFixed(4)}`,
    "",
    "bucket       n   predicted   actual",
  ];
  for (const bucket of report.buckets) {
    const label = `${bucket.lo.toFixed(1)}-${bucket.hi.toFixed(1)}`.padEnd(12);
    const predicted = bucket.meanPredicted == null ? "   -  " : bucket.meanPredicted.toFixed(3);
    const actual = bucket.actualRate == null ? "  -" : bucket.actualRate.toFixed(3);
    lines.push(`${label} ${String(bucket.count).padStart(3)}   ${predicted}      ${actual}`);
  }
  if (report.byQuestion.length > 0) {
    lines.push("", "by question");
    for (const row of report.byQuestion) {
      lines.push(`  ${row.question}: n=${row.rows} brier=${row.brier == null ? "n/a" : row.brier.toFixed(4)}`);
    }
  }
  return lines.join("\n");
}

/** Reliability diagram. The diagonal is perfect calibration. */
export function reliabilitySvg(report: CalibrationReport): string {
  const width = 480;
  const height = 360;
  const left = 48;
  const bottom = 36;
  const plot = 280;
  const points = report.buckets
    .filter((bucket) => bucket.count > 0 && bucket.meanPredicted != null && bucket.actualRate != null)
    .map((bucket) => {
      const x = left + (bucket.meanPredicted ?? 0) * plot;
      const y = height - bottom - (bucket.actualRate ?? 0) * plot;
      return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${4 + Math.min(8, bucket.count)}" fill="#1f4b3a" />`;
    })
    .join("\n  ");
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="100%" height="100%" fill="#f7f4ee"/>
  <text x="${left}" y="28" font-family="Georgia, serif" font-size="18" fill="#1c1a16">Reliability</text>
  <line x1="${left}" y1="${height - bottom}" x2="${left + plot}" y2="${height - bottom}" stroke="#1c1a16"/>
  <line x1="${left}" y1="${height - bottom}" x2="${left}" y2="${height - bottom - plot}" stroke="#1c1a16"/>
  <line x1="${left}" y1="${height - bottom}" x2="${left + plot}" y2="${height - bottom - plot}" stroke="#b08968" stroke-dasharray="4 4"/>
  ${points}
  <text x="${left + plot - 70}" y="${height - 8}" font-family="ui-sans-serif, sans-serif" font-size="11" fill="#1c1a16">predicted</text>
  <text x="8" y="${height - bottom - plot + 12}" font-family="ui-sans-serif, sans-serif" font-size="11" fill="#1c1a16">actual</text>
</svg>
`;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}
