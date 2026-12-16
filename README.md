# Pump.fun 6H Paper Trading Sprint — Second-Wave Dip Buyer

[![make.fun · u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)
[![rank](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5/aangerk/pumpfun-6h-tidy-20261216/rank.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)
[![reward](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5/aangerk/pumpfun-6h-tidy-20261216/reward.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)

A deterministic paper-trading bot for pump.fun bonding curves, entered in
the make.fun bounty "Pump.fun 6H Paper Trading Sprint: Free Entry, Top 10
Paid": https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5

## Strategy in one paragraph

Skip the launch scramble. Wait for a curve that has already proved real
demand (12–70 SOL real reserve, ≥12 distinct non-creator buyers, still
≥1.6× its launch price), pulled back 14–45% from its recent peak, and
shows fresh buy flow again (≥0.25 SOL net inflow from ≥3 buyers over the
last 25 slots, sells under 55% of flow, creator has not sold). Buy once
with a fixed 0.12 SOL ticket — never average down, never re-enter a mint —
and exit on +28% take-profit, −9% stop-loss, a trailing stop armed at
+14%, creator dump, heavy net outflow, staleness, or a 600-slot max hold.
A separate 0.01 SOL probe lane only keeps the 20-distinct-mint round-trip
guardrail on pace and sells immediately. Full rationale: `STRATEGY.md`.

## Why this shape

- **Fees punish churn:** ~125 bps curve fee per side plus tx fees means a
  round trip needs roughly +2.5% just to break even, so entries are
  selective (58 round trips on the 24h dev window) and exits are decisive.
- **The dip, not the spike:** buying the first vertical move pays sniper
  prices; a proven curve's pullback with returning flow has a defined
  invalidation (the stop) and room back to the peak.
- **Risk is bounded by construction:** fixed ticket, one entry per mint,
  at most 5 open positions (pending buys counted), every position has a
  hard stop; dev-window max drawdown was ~1% against a 50% guardrail.
- **Deterministic:** no clock, no randomness, no network — decisions use
  only the replay harness's hello/batch/orders state, so both grading
  executions produce byte-identical action logs (verified locally).

## Dev-window result (honest)

On the kit's frozen dev dataset (128,058 events), `grade-local` gave net
**−0.029 SOL**, 58 coins / 58 round trips, win rate 17%, max drawdown
0.9%, guardrails met. That is below holding cash on the dev window — a
small, controlled loss, not a proven edge. The final window is a fresh
6 hours of chain data; this entry bets the second-wave pattern generalises
better than launch-chasing momentum, with drawdown kept tiny either way.

## Layout

- `main.ts` — the bot (Node 22, standard library only, via the kit shim)
- `vendor/makefun-bot.ts` — the kit's replay/v2 shim, copied byte for byte
- `STRATEGY.md` — parameters and reasoning
- `LICENSE` — MIT

## License

MIT — see LICENSE.
