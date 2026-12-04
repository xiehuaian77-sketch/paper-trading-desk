import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { PaperBroker } from "../broker/paper.js";
import { runSession } from "../desk/session.js";
import { HttpJudgeClient, startJudge } from "../judge/index.js";
import { readEvents } from "../logs/logger.js";
import { buildSessionBars, loadBars } from "../market/feed.js";
import { spyUniverse } from "../market/universe.js";
import type { BotKind } from "../questions/index.js";
import {
  calibrationReport,
  dailySummary,
  formatCalibration,
  formatDaily,
  reliabilitySvg,
} from "../reports/index.js";
import { LOCAL_DESK_SECRET, PINNED_MODEL } from "../shared/constants.js";

const HELP = `Paper trading desk. No live orders.

  npm run shadow
  npm run paper
  npm run judge
  npm run report:calibration
  npm run report:daily

  tsx cli/main.ts shadow|paper [--bot gambler|house|spy] [--bars 40] [--seed 7] [--fixture path]
  tsx cli/main.ts judge [--port 43111]
  tsx cli/main.ts report calibration|daily [--log runs/...]

Shadow asks the judge and logs the order it would send. Paper sends that order to the paper broker.
Neither mode can reach a live venue. Default judge is the local mock. Set JUDGE_URL to use a judge you started yourself.
`;

async function main(argv: string[]): Promise<void> {
  const [command, extra, ...rest] = argv;
  const flags = parseFlags([extra, ...rest].filter((item): item is string => Boolean(item)));
  if (!command || command === "help" || flags.help === true) {
    console.log(HELP);
    return;
  }
  if (command === "judge") {
    await serveJudge(flags);
    return;
  }
  if (command === "report") {
    await report(extra ?? "calibration", flags);
    return;
  }
  if (command === "shadow" || command === "paper") {
    await session(command, flags);
    return;
  }
  throw new Error(`Unknown command "${command}".\n${HELP}`);
}

async function session(mode: "shadow" | "paper", flags: Flags): Promise<void> {
  const bot = parseBot(flags.bot);
  const seed = numberFlag(flags.seed, 7);
  const tradable = numberFlag(flags.bars, 40);
  const bars = flags.fixture
    ? await loadBars(String(flags.fixture))
    : buildSessionBars({
        seed,
        tradable,
        spreadBps: bot === "house" ? 48 : 8,
      });
  const secret = process.env.DESK_SECRET || LOCAL_DESK_SECRET;
  const external = process.env.JUDGE_URL;
  const started = external
    ? null
    : await startJudge({
        port: 0,
        secret,
        mode: judgeMode(),
        apiKey: process.env.TYPESAFE_API_KEY,
      });
  const baseUrl = external ?? started?.url;
  if (!baseUrl) throw new Error("Judge URL is missing.");
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const logDir = path.resolve("runs", `${mode}-${bot}-${stamp}`);
  try {
    const result = await runSession({
      mode,
      bot,
      bars,
      listings: bot === "spy" ? spyUniverse() : undefined,
      logDir,
      judge: new HttpJudgeClient(baseUrl, secret),
      broker: new PaperBroker(),
      secrets: [secret, process.env.TYPESAFE_API_KEY ?? ""].filter((value) => value.length > 0),
      decisionBudgetMs: numberFlag(flags.budget, 1_000),
    });
    await mkdir("runs", { recursive: true });
    await writeFile(path.join("runs", "latest"), result.logFile, "utf8");
    console.log(`${mode} session (${bot})`);
    console.log(`  model pin: ${PINNED_MODEL}`);
    console.log(`  decisions: ${result.decisions}`);
    console.log(`  fills: ${result.fills}`);
    console.log(`  pnl after fees: ${result.pnlAfterFees.toFixed(2)}`);
    console.log(`  vetoes: ${result.vetoes}`);
    console.log(`  halted: ${result.halted}`);
    console.log(`  log: ${result.logFile}`);
    console.log("Paper trading only. No live order was sent.");
  } finally {
    if (started) await started.close();
  }
}

async function serveJudge(flags: Flags): Promise<void> {
  const secret = process.env.DESK_SECRET || LOCAL_DESK_SECRET;
  const mode = judgeMode();
  const port = numberFlag(flags.port ?? process.env.JUDGE_PORT, 43111);
  const running = await startJudge({
    port,
    secret,
    mode,
    apiKey: process.env.TYPESAFE_API_KEY,
  });
  console.log(`Judge listening on ${running.url} (${running.mode}, ${PINNED_MODEL}).`);
  console.log("The TypeSafe key stays in this process. Bots send only the desk secret.");
  await new Promise(() => undefined);
}

async function report(kind: string, flags: Flags): Promise<void> {
  const logPath = await resolveLog(flags.log);
  const events = await readEvents(String(logPath));
  const dir = logPath.endsWith(".jsonl") ? path.dirname(logPath) : logPath;
  if (kind === "daily") {
    const summary = dailySummary(events);
    const text = formatDaily(summary);
    await writeFile(path.join(dir, "daily.txt"), `${text}\n`, "utf8");
    console.log(text);
    return;
  }
  if (kind !== "calibration") throw new Error(`Unknown report "${kind}".`);
  const reportBody = calibrationReport(events);
  const text = formatCalibration(reportBody);
  await writeFile(path.join(dir, "calibration.txt"), `${text}\n`, "utf8");
  await writeFile(path.join(dir, "calibration.svg"), reliabilitySvg(reportBody), "utf8");
  console.log(text);
  console.log(`chart: ${path.join(dir, "calibration.svg")}`);
}

function judgeMode(): "mock" | "typesafe" {
  const mode = process.env.JUDGE_MODE ?? "mock";
  if (mode === "mock" || mode === "typesafe") return mode;
  throw new Error(`JUDGE_MODE must be mock or typesafe, got ${mode}.`);
}

async function resolveLog(flag: string | boolean | undefined): Promise<string> {
  if (typeof flag === "string") return path.resolve(flag);
  try {
    const pointer = (await readFile(path.resolve("runs/latest"), "utf8")).trim();
    if (pointer) return pointer;
  } catch {
    // Fall through to the error below.
  }
  throw new Error("Pass --log runs/<session>/events.jsonl, or run a session first.");
}

function parseBot(value: string | boolean | undefined): BotKind {
  const bot = typeof value === "string" ? value : "gambler";
  if (bot === "gambler" || bot === "house" || bot === "spy") return bot;
  throw new Error(`Unknown bot "${bot}". Use gambler, house, or spy.`);
}

function numberFlag(value: string | boolean | undefined, fallback: number): number {
  if (typeof value !== "string") return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new Error(`Expected a number, got ${value}.`);
  return parsed;
}

interface Flags {
  [key: string]: string | boolean | undefined;
}

function parseFlags(argv: string[]): Flags {
  const flags: Flags = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token || !token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) flags[key] = true;
    else {
      flags[key] = next;
      i += 1;
    }
  }
  return flags;
}

main(process.argv.slice(2)).catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(message);
  process.exitCode = 1;
});
