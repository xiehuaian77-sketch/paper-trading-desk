# Paper trading desk

This is a paper-trading skeleton of a 24/7 desk. It never places a live order. There is no exchange client, no wallet, and no signing code. `createBroker("live")` throws before any network call. Run it with the built-in market simulator and the mock judge. No API key is required.

The loop is the one in the desk spec:

**code calculates state → the judge answers one battery → policy combines the answers → risk can veto → the paper broker fills.**

Jev, when you later point the judge at it, labels the state. It does not size the trade, move the stop, or clear a risk check.

## Run it

Node.js 22 or newer.

```bash
npm install
npm test
npm run shadow
npm run paper
```

`npm run shadow` asks the judge and writes the order the policy would send. The broker is not called.

`npm run paper` sends that order to the in-process paper broker. A default gambler run on seed 7 is a round trip in the simulator: a few fills, a mark-to-market pnl after fees, and a log under `runs/`.

```bash
npm run paper -- --bot house --bars 12 --seed 7
npm run paper -- --bot spy --bars 6 --seed 3
npm run shadow -- --bot gambler --bars 40 --seed 7
npm run shadow -- --fixture market/fixtures/recorded-bars.json
```

Reports read the latest session, or a log you name. The calibration report writes a reliability chart next to the log.

```bash
npm run report:calibration
npm run report:daily
npm run report:calibration -- --log runs/paper-gambler-<stamp>/events.jsonl
```

The calibration report buckets predicted probability against the later outcome and prints the Brier score. The daily summary counts decisions, verified fills, pnl after fees, and every risk veto.

## What a session does

1. The simulator (or a fixture file) emits bars. Nothing talks to an exchange.
2. `state/` builds a snapshot from bars whose timestamp is at or before the decision. Mid, spread, imbalance, realized vol, three return windows, inventory, and drawdown are computed here. A missing window stays null.
3. The judge state is the few fields that battery reads. It has to stay under 400 tokens. Labels that exist only to score calibration later are not included.
4. The desk calls the judge once, with that bot's full battery. The judge returns the answers raw. It does not choose an action.
5. `policy/` combines the answers with weights and one threshold per action. Thresholds are higher where being wrong costs the ticket (a new long, a copied wallet) and lower where being late is the expensive mistake (an exit, a grid breakout, a rug). Size comes from `policy/size.ts`. Confidence is stored on the answer and is not an input to size or to the exit.
6. `risk/` vetoes the order if it breaks a hard limit. A veto is logged with its code. The book does not open.
7. In paper mode the paper broker fills at the touch, or rests a house quote one percent under the bid. The desk opens the book only after `verifyFill` or `verifyWorking` succeeds. In shadow mode the same decision is logged with `executed: false` and the broker methods are not called.
8. While the book is open, the desk manages that position and does not scan. Closing it is what allows the next scan.
9. Five bars later the outcome is appended, so calibration can be measured on your own tape.

The wall-clock deadline is `decisionBudgetMs` (default 1000). If the judge has not answered inside that budget, the desk holds. A replay runs as fast as the machine; the budget is the stand-in for "before the next bar."

## Layout

| Path | Responsibility |
| --- | --- |
| `state/` | Deterministic snapshot. No lookahead. |
| `questions/` | One file per bot: gambler, house, spy. One judgment per question. Every choice includes `other`. |
| `policy/` | Thresholds, weights, and rule-based size. |
| `risk/` | Hard vetoes, the deadline, the fallback ladder, and the volume exit. |
| `broker/` | Paper broker behind the broker interface. The live constructor throws. |
| `filter/` | Funnel, cheapest check first, and a bench whose duration depends on the reason. |
| `book/` | One open position. |
| `logs/` | JSONL of snapshots, questions, answers, decisions, vetoes, fills, and outcomes. |
| `judge/` | Mock judge, HTTP judge, and the official TypeSafe SDK call. |
| `market/` | Seeded simulator and `market/fixtures/recorded-bars.json`. |
| `reports/` | Calibration (Brier score, buckets, SVG) and the daily summary. |
| `desk/` | The session loop. |
| `cli/` | `shadow`, `paper`, `judge`, `report`. |

## The three batteries

Gambler, every bar, one call:

- Choice: regime — trending / mean-reverting / chaotic / other
- Noul: is buying pressure building right now?
- Score 0–3: how well does this match the setup in the rulebook?
- Choice: best action — long / short / hold / other
- Noul: has execution quality degraded in the last minutes?

Entry requires a trending regime, a setup score of at least 2, action probability over the entry threshold, buying pressure on the same side, execution that has not degraded, and a combined score over its threshold. Size is 5% of equity, capped at $500.

House:

- Choice: range state — inside / testing an edge / breaking out / other
- Noul: is the incoming flow toxic?
- Score 0–3: is this an environment worth quoting into?
- Noul: is volume still flowing?

A breakout probability of 0.35 pauses the quote. Toxic flow pulls it. Dead volume kills it. The quote notional is $500, from the rule, not from the score. The reservation price stays in code; the paper broker rests a single limit so the book lock is visible.

Spy:

- Choice: the wallet's record — skilled / lucky / bot-like / insider-like / other
- Noul: is this move consistent with how this wallet usually trades?
- Choice: mirror it — full / partial / skip / other
- Noul: given the flags code found, does this token look like a rug?

Hard flags are removed before the judge is asked. A honeypot, an open mint, unlocked liquidity, fewer than 40 holders, or a top-10 share of 35% or more never becomes a question. Full mirrors are $250 and partial mirrors are $100.

## Filter and bench

The funnel kills in order: data already in hand, then one lookup (holders, when they were not on the candidate), then hard facts, then one judge call per survivor, then a single pick. The pick is the highest combined score. Every rejection is a `rejection` event whose `check` is the stage that fired (`free.wide_spread`, `hard.honeypot`, `jev.rug`, `final.not_selected`, …).

The reason sets the bench. A honeypot does not expire. "Too early" (under 15 minutes old) is benched for 20 minutes. Wide books, quiet books, concentration, and a judge skip each have their own clock in `filter/bench.ts`.

## Risk

Checked in code before every new order. Nothing in the judge response can skip these.

- Max notional per market and in total
- Daily loss limit, which halts new risk
- Leverage cap (default 1)
- Range guard
- Economics: expected edge below fees plus gas is a no. The minimum fee is $0.95, so a $20 ticket loses 4.75% on entry
- Model version must be the pinned id

The version pin is `jev-1.14.0`. The desk sends that id, logs the `model` string on the response, and vetoes anything else, including `jev-latest` and `jev-preview`.

Exit on a number does not ask the model. If volume over the last 6 hours is under 20% of trailing 24 hour volume, the position is closed. If volume data stops, the desk retries twice and then closes anyway.

Fallback ladder, owned by `risk/fallback.ts`:

| Failure | What the desk does |
| --- | --- |
| Answer misses the deadline | Hold |
| API down | Pull quotes and flatten |
| Repeated errors (3) | Halt, and write a halt event |
| Rate limited | Back off and retry, until the deadline |
| Malformed question | Do not retry. The battery stays frozen |

A confident answer is not a fill. The book updates only after the paper broker result passes verification.

## Point the judge at Jev later

Bot code stays as it is. Only the judge process holds the TypeSafe key.

Local default: `JUDGE_MODE` is unset or `mock`. `npm run shadow` and `npm run paper` start a mock judge on an ephemeral port and call it with the desk secret. The secret defaults to `local-desk` and is redacted from logs.

To use the real API:

```bash
# judge process. This is the only place TYPESAFE_API_KEY is read.
export JUDGE_MODE=typesafe
export TYPESAFE_API_KEY=...          # trading-only, withdrawals disabled; never commit it
export DESK_SECRET=...               # not the default local-desk
npm run judge

# desk process. Same DESK_SECRET. No TypeSafe key.
export JUDGE_URL=http://127.0.0.1:43111
export DESK_SECRET=...
npm run shadow
```

The judge checks `X-Desk-Secret`, calls `POST /v1/systemone` through `@typesafe-ai/sdk` with model `jev-1.14.0`, and returns the body unchanged. SDK retries are off so the desk ladder, not the SDK, decides whether a 429 is retried and a 400 is not. The mock stays available for tests and for machines without a key. See `.env.example`.

Do not put a key in source, in a fixture, or in a log line. The judge refuses `JUDGE_MODE=typesafe` when the key is missing or the desk secret is still the local default.
