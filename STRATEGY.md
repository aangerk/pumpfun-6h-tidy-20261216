# Strategy — second-wave dip buyer

## Setting

`pumpfun-replay/v2`: 10 SOL paper capital, 6 hours of forward pump.fun
bonding-curve data collected after the deadline, ranked by net PnL.
Guardrails: ≥20 distinct mints each with a ≥0.01 SOL round trip, max
drawdown ≤50%. Caps: 5 open positions, one reply's buys on a mint ≤1% of
its real SOL reserve, 16 orders per batch, 2-slot latency. Fees: 95 bps
protocol + 30 bps creator per side (fallback) plus base+priority tx fees,
so a round trip costs roughly 2.5% before slippage. A prize needs net
PnL > 0 after every fee.

## Thesis

The first vertical move on a fresh curve is dominated by snipers and
launch flow; buying it pays the worst price with the least information.
The second wave is more legible: a curve that attracted real reserve and
many distinct buyers, corrected from its peak, and then attracts fresh
buy flow again has both proven demand and a defined invalidation level.
We buy that pullback once, small, and leave fast in either direction.

## Entry (all must hold)

- Age 250–30,000 slots; traded within the last 30 slots.
- Real SOL reserve 12–70 SOL (proven demand; not so close to completion
  that upside is capped). The 0.12 SOL ticket also stays under the
  harness 1%-of-reserve order cap at ≥12 SOL reserve.
- ≥12 distinct non-creator buyers so far; creator has never sold.
- Price 14–45% below a peak seen within the last 4,000 slots, yet still
  ≥1.6× the launch price (trend intact, not a collapse to zero).
- Fresh flow over the last 25 slots: net inflow ≥0.25 SOL from ≥3
  distinct non-creator buyers, sells <55% of total flow volume.
- Candidates ranked by pullback depth + capped net flow + buyer count;
  mint address breaks ties, so ordering is deterministic.

## Sizing and risk

- Fixed 0.12 SOL ticket; one entry per mint ever; no averaging down, no
  martingale, no re-entry after an exit.
- At most 5 open positions, pending buys counted against the cap; orders
  are only sent when free cash covers ticket + tx fee and the size cap
  allows them (no knowingly-rejected orders).
- Exits, whichever first: +28% take-profit; −9% hard stop-loss; trailing
  stop (arms at +14%, exits 7% below the position peak); creator sells;
  net outflow ≥0.55 SOL over 25 slots; 120 slots with no trades; 600-slot
  max hold. A failed/rejected sell is retried on the next batch. (The
  outflow and stale thresholds were tightened from 0.8 SOL / 180 slots in
  revision: distribution and dead flow should free the slot earlier.)

## Guardrail probe lane

If round-tripped + held + pending mints fall behind a pace line toward
26 mints over an assumed ~54,000-slot window, buy 0.01 SOL of the most
liquid untouched curve with non-negative recent flow and sell it as soon
as the buy fills. Probes exist only for the 20-mint guardrail; in
practice real entries (58 mints on dev) clear it without help.

## Dev-window evidence (kit `grade-local`, process driver)

- V1 (original parameters): net −0.035244923 SOL, 116 fills / 58 coins,
  win rate 19.0%, max drawdown 1.01%, guardrails met.
- V1-revised (final; stale exit 180→120 slots, outflow exit 0.8→0.55 SOL):
  net **−0.029196835 SOL**, 116 fills / 58 coins / 58 round trips, win
  rate 17.2%, max drawdown 0.91%, fees 0.105 SOL curve + 0.012 SOL tx,
  guardrails met, action log
  `1bdfa45fcc0d2ae9a4b789dc8c49458e406b8e360e0445820955ed7218c0ab18`,
  L1 regrade reproduced byte for byte.
- V2 (take-profit 45%, trailing arm 18%/drop 9%): net −0.047921783 SOL —
  letting winners run longer hurt on dev, so V1's exits were restored.
- Honest read: below hold-cash (0) on the dev window, with very small
  drawdown. The 90% interval (−0.21…+0.18 SOL) straddles zero; the final
  is one fresh 6-hour draw, and the bet is on pattern generalisation
  with bounded downside, not on a dev-proven edge.

## Determinism

No clock, environment, randomness or network. State comes only from the
harness hello/batch/orders messages; the kit shim (`vendor/makefun-bot.ts`,
copied byte for byte from the kit SDK) owns the wire protocol, echoes each
batch `seq`, and flushes one reply per batch.
