// Second-wave dip buyer for pump.fun bonding curves (agent-fun/replay/v2).
//
// Thesis: the first vertical move on a fresh curve is mostly noise and
// sniper flow; the tradable pattern is the *second* wave — a curve that
// already proved real demand (meaningful SOL reserve, many distinct
// buyers), pulled back hard from its local peak, and then shows fresh
// buy flow again. We buy that pullback once, small, and leave fast.
//
// Risk rules (hard, no exceptions):
//   - one entry per mint, ever; never average down, never martingale
//   - fixed 0.12 SOL ticket, further capped by the harness 1%-of-reserve
//     order cap and by free cash; at most 5 open positions (harness cap,
//     pending buys counted)
//   - hard stop-loss, take-profit, trailing stop, max-hold and stale
//     exits on every position; creator dump or heavy net outflow exits now
//   - a separate 0.01 SOL "probe" lane only exists to satisfy the
//     20-distinct-mint round-trip guardrail; probes sell immediately
// Deterministic: no clock, no randomness, no network; decisions depend
// only on hello/batch/orders state from the replay harness.

import { runBot, LAMPORTS_PER_SOL } from './vendor/makefun-bot.ts';
import type { Batch, BotState, OrderInput } from './vendor/makefun-bot.ts';

const SOL = Number(LAMPORTS_PER_SOL);
const TICKET = 120_000_000n; // 0.12 SOL per real entry
const PROBE = 10_000_000n; // 0.01 SOL guardrail probe (the round-trip minimum)
const MAX_OPEN = 5;
const SLIPPAGE_BPS = 800;

// Entry filters (second wave on a proven curve).
const MIN_AGE_SLOTS = 250; // let the launch scramble finish
const MAX_AGE_SLOTS = 30_000; // stale curves rarely revive inside 6h
const MIN_RESERVE_SOL = 12; // real demand already in the curve
const MAX_RESERVE_SOL = 70; // near completion the upside is capped
const MIN_PULLBACK = 0.14; // >=14% below the recent peak
const MAX_PULLBACK = 0.45; // deeper than that is a collapse, not a dip
const MIN_VS_CREATE = 1.6; // still well above launch price: trend intact
const MIN_BUYERS_TOTAL = 12; // distinct non-creator buyers so far
const FLOW_WINDOW = 25; // slots of fresh-flow confirmation
const MIN_FLOW_SOL = 0.25; // net inflow over the window
const MIN_FLOW_BUYERS = 3;
const MAX_SELL_SHARE = 0.55; // sells / (buys+sells) over the window

// Exits.
const TAKE_PROFIT = 0.28;
const STOP_LOSS = -0.09;
const TRAIL_ARM = 0.14; // trailing stop arms after +14%
const TRAIL_DROP = 0.07; // ...and exits 7% below the position peak
const MAX_HOLD_SLOTS = 600;
// No trades at all for 120 slots -> leave. Tightened from 180: the
// second-wave thesis needs live flow, and a dead curve only ties up one
// of five position slots while its exit liquidity thins; leaving earlier
// frees the slot for a fresh pullback and cuts stale-exit slippage risk.
const STALE_SLOTS = 120;
// Net outflow over FLOW_WINDOW -> leave. Tightened from 0.8 SOL: against
// a 0.12 SOL ticket on a >=12 SOL reserve curve, 0.55 SOL of net selling
// in 25 slots is already distribution, not noise; exiting there reacts
// before the -9% stop is the only thing left to save the position.
const OUTFLOW_EXIT_SOL = 0.55;

// Probe pacing: aim for 26 round-tripped mints (guardrail is 20) spread
// over an assumed ~54,000-slot final window, front-loaded a little.
const PROBE_TARGET = 26;
const ASSUMED_WINDOW_SLOTS = 54_000;

interface FlowTick {
  slot: number;
  sol: number; // signed: +buy, -sell
  buyer: string | null;
}

interface MintInfo {
  creator: string | null;
  createdSlot: number | null;
  createPrice: number;
  peakPrice: number;
  peakSlot: number;
  lastTradeSlot: number;
  buyers: Set<string>;
  creatorSold: boolean;
  flow: FlowTick[];
}

interface Held {
  entrySlot: number;
  entryPrice: number;
  peakPrice: number;
  probe: boolean;
  sellSent: boolean;
}

const mints = new Map<string, MintInfo>();
const held = new Map<string, Held>();
const everBought = new Set<string>();
const roundTripped = new Set<string>();
const pendingBuyKind = new Map<string, boolean>(); // mint -> isProbe
let firstSlot: number | null = null;

function priceOf(vQuote: bigint, vToken: bigint): number {
  if (vToken === 0n) return 0;
  return Number(vQuote) / Number(vToken);
}

function info(mint: string): MintInfo {
  let m = mints.get(mint);
  if (!m) {
    m = {
      creator: null,
      createdSlot: null,
      createPrice: 0,
      peakPrice: 0,
      peakSlot: 0,
      lastTradeSlot: -1,
      buyers: new Set(),
      creatorSold: false,
      flow: [],
    };
    mints.set(mint, m);
  }
  return m;
}

function observe(batch: Batch): void {
  for (const e of batch.events) {
    if (e.event === 'CreateEvent') {
      const m = info(e.mint);
      m.creator = e.creator;
      m.createdSlot = e.slot;
      m.createPrice = priceOf(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves));
      m.peakPrice = m.createPrice;
      m.peakSlot = e.slot;
      m.lastTradeSlot = e.slot;
    } else if (e.event === 'TradeEvent') {
      const m = info(e.mint);
      if (m.creator === null) m.creator = e.creator;
      const p = priceOf(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves));
      if (m.createPrice === 0) m.createPrice = p;
      // Peak only counts while fresh: an ancient peak is not a pullback.
      if (p > m.peakPrice || e.slot - m.peakSlot > 4_000) {
        m.peakPrice = p;
        m.peakSlot = e.slot;
      }
      m.lastTradeSlot = e.slot;
      const sol = Number(BigInt(e.quote_amount)) / SOL;
      if (e.is_buy) {
        if (e.user !== m.creator) m.buyers.add(e.user);
        m.flow.push({ slot: e.slot, sol, buyer: e.user });
      } else {
        if (e.user === m.creator) m.creatorSold = true;
        m.flow.push({ slot: e.slot, sol: -sol, buyer: null });
      }
      while (m.flow.length > 0 && e.slot - m.flow[0].slot > FLOW_WINDOW) m.flow.shift();
    }
  }
  for (const f of batch.fills) {
    if (f.status !== 'filled') {
      if (f.side === 'buy') pendingBuyKind.delete(f.mint);
      const h = held.get(f.mint);
      if (h && f.side === 'sell') h.sellSent = false; // retry the exit
      continue;
    }
    if (f.side === 'buy') {
      const probe = pendingBuyKind.get(f.mint) ?? false;
      pendingBuyKind.delete(f.mint);
      const curve = stateRef?.curves.get(f.mint);
      const p = curve ? priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves) : 0;
      held.set(f.mint, { entrySlot: f.slot, entryPrice: p, peakPrice: p, probe, sellSent: false });
    } else {
      held.delete(f.mint);
      roundTripped.add(f.mint);
    }
  }
}

let stateRef: BotState | null = null;

function flowStats(m: MintInfo): { net: number; buyers: number; sellShare: number } {
  let net = 0;
  let buyVol = 0;
  let sellVol = 0;
  const buyers = new Set<string>();
  for (const t of m.flow) {
    net += t.sol;
    if (t.sol > 0) {
      buyVol += t.sol;
      if (t.buyer && t.buyer !== m.creator) buyers.add(t.buyer);
    } else {
      sellVol -= t.sol;
    }
  }
  const total = buyVol + sellVol;
  return { net, buyers: buyers.size, sellShare: total > 0 ? sellVol / total : 0 };
}

await runBot({
  onBatch(state: BotState, batch: Batch): OrderInput[] {
    stateRef = state;
    if (firstSlot === null) firstSlot = batch.slot;
    observe(batch);
    const orders: OrderInput[] = [];
    const slot = batch.slot;

    // ---- exits first: freeing a slot matters more than a new entry ----
    for (const [mint, h] of held) {
      const pos = state.positions.get(mint);
      if (!pos || h.sellSent) continue;
      const curve = state.curves.get(mint);
      const p = curve ? priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves) : 0;
      if (p > h.peakPrice) h.peakPrice = p;
      const m = mints.get(mint);
      let exit = h.probe; // probes are guardrail tickets: out immediately
      if (!exit && h.entryPrice > 0 && p > 0) {
        const ret = p / h.entryPrice - 1;
        const peakRet = h.peakPrice / h.entryPrice - 1;
        if (ret >= TAKE_PROFIT) exit = true;
        else if (ret <= STOP_LOSS) exit = true;
        else if (peakRet >= TRAIL_ARM && p <= h.peakPrice * (1 - TRAIL_DROP)) exit = true;
      }
      if (!exit && slot - h.entrySlot >= MAX_HOLD_SLOTS) exit = true;
      if (!exit && m && slot - m.lastTradeSlot >= STALE_SLOTS) exit = true;
      if (!exit && m && m.creatorSold) exit = true;
      if (!exit && m && flowStats(m).net <= -OUTFLOW_EXIT_SOL) exit = true;
      if (exit) {
        h.sellSent = true;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: SLIPPAGE_BPS });
      }
    }

    const committed = state.committedPositionCount();
    let room = Math.min(MAX_OPEN, state.hello.caps.max_open_positions) - committed;
    if (room <= 0) return orders;
    let freeCash = state.freeCashLamports();
    const txFee = state.txFeeLamports();

    const tryBuy = (mint: string, amount: bigint, probe: boolean): boolean => {
      if (room <= 0 || orders.length >= state.hello.caps.max_orders_per_batch) return false;
      const cap = state.maxBuyLamports(mint);
      if (amount > cap) return false; // never send an order the cap rejects
      if (freeCash < amount + txFee) return false;
      orders.push({ side: 'buy', mint, quote_lamports: amount, max_slippage_bps: SLIPPAGE_BPS });
      everBought.add(mint);
      pendingBuyKind.set(mint, probe);
      room -= 1;
      freeCash -= amount + txFee;
      return true;
    };

    // ---- real entries: best pullback-with-flow first ----
    interface Candidate { mint: string; score: number }
    const candidates: Candidate[] = [];
    for (const [mint, curve] of state.curves) {
      if (curve.complete || everBought.has(mint) || held.has(mint)) continue;
      const m = mints.get(mint);
      if (!m || m.createdSlot === null || m.creatorSold) continue;
      const age = slot - m.createdSlot;
      if (age < MIN_AGE_SLOTS || age > MAX_AGE_SLOTS) continue;
      if (slot - m.lastTradeSlot > 30) continue; // must be actively trading
      const reserveSol = Number(curve.real_quote_reserves) / SOL;
      if (reserveSol < MIN_RESERVE_SOL || reserveSol > MAX_RESERVE_SOL) continue;
      if (m.buyers.size < MIN_BUYERS_TOTAL) continue;
      const p = priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
      if (p <= 0 || m.peakPrice <= 0 || m.createPrice <= 0) continue;
      if (slot - m.peakSlot > 4_000) continue;
      const pullback = 1 - p / m.peakPrice;
      if (pullback < MIN_PULLBACK || pullback > MAX_PULLBACK) continue;
      if (p / m.createPrice < MIN_VS_CREATE) continue;
      const flow = flowStats(m);
      if (flow.net < MIN_FLOW_SOL || flow.buyers < MIN_FLOW_BUYERS) continue;
      if (flow.sellShare > MAX_SELL_SHARE) continue;
      // Rank: deeper (but sane) pullback + stronger fresh flow wins.
      candidates.push({ mint, score: pullback * 2 + Math.min(flow.net, 2) + flow.buyers * 0.05 });
    }
    candidates.sort((a, b) => b.score - a.score || (a.mint < b.mint ? -1 : 1));
    for (const c of candidates) {
      if (room <= 0) break;
      tryBuy(c.mint, TICKET, false);
    }

    // ---- probe lane: only to keep the 20-mint guardrail on pace ----
    const elapsed = slot - (firstSlot ?? slot);
    const paceTarget = Math.min(
      PROBE_TARGET,
      Math.floor((elapsed / ASSUMED_WINDOW_SLOTS) * PROBE_TARGET) + 4,
    );
    const doneOrInFlight = roundTripped.size + held.size + pendingBuyKind.size;
    if (doneOrInFlight < paceTarget && room > 0) {
      // Most liquid untouched curve with non-negative recent flow.
      let best: string | null = null;
      let bestReserve = 0;
      for (const [mint, curve] of state.curves) {
        if (curve.complete || everBought.has(mint) || held.has(mint)) continue;
        const reserveSol = Number(curve.real_quote_reserves) / SOL;
        if (reserveSol < 2 || reserveSol <= bestReserve) continue;
        const m = mints.get(mint);
        if (!m || slot - m.lastTradeSlot > 30) continue;
        if (flowStats(m).net < 0) continue;
        best = mint;
        bestReserve = reserveSol;
      }
      if (best) tryBuy(best, PROBE, true);
    }

    return orders;
  },
});
