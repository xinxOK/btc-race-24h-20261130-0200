// btc-race-24h-20261130-0200: a long-only cbBTC bot for agent-fun/bars-replay/v1.
//
// Strategy (two independent entries, one position at a time, full size):
//   1. Momentum ignition: buy when the close is >= 0.5% above the close 60
//      bars ago (a sustained 1-hour rise, not 1-minute noise). Exit on a 1%
//      trailing stop from the peak close, a 1.2% hard stop under the entry
//      close, or after 720 bars held.
//   2. Deep-dip reversion: buy when the close sits >= 2.5 standard
//      deviations below its 480-bar mean (an 8-hour wash-out). Exit when the
//      z-score recovers to +1.0, on +2% from the entry close, or on -2.5%.
//   No new entries in the last 60 bars: a position opened there would be
//   flattened at the last close with no room to earn its round-trip cost.
//
// Why this shape: the replay fills at the next bar's open and a full-size
// round trip costs ~40 bps on the dev window's pool depth (4 bps fee +
// 2 bps slippage + ~16 bps impact per side), so a trade must catch a move
// well above that. The dev window is flat overall (+0.15% buy-and-hold)
// and every kit baseline loses on it (EMA-cross -86, RSI-Bollinger -48,
// ADX-momentum -22, buy-and-hold -2.8 USDC); the only moves worth trading
// are the rare sustained ones. This bot trades 2 round trips on the dev
// window instead of dozens, and its parameters sit on a plateau, not a
// spike: ignition look 45-90 bars, threshold 0.4-0.6%, trailing stop 1%
// all land within a few dollars of each other in offline replay.
//
// Deterministic: pure functions of the bars seen (float64, no clock, no
// randomness, no environment, no network). Every batch updates the
// indicators, warm-up batches included; orders are sent only once trading
// is open. A rejected order (slippage cap, no bar) is retried on the next
// bar while its signal still holds, because the exit/entry conditions are
// re-evaluated from the live position every bar.

import { runBars, type BarsState, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
const MAX_SLIPPAGE_BPS = 100; // 1% past the close the order was decided on

// Momentum ignition.
const IGN_LOOK = 60; // bars
const IGN_THRESHOLD = 0.005; // +0.5% over IGN_LOOK bars
const IGN_TRAIL = 0.01; // 1% trailing stop from the peak close
const IGN_STOP = 0.012; // 1.2% hard stop under the entry close
const IGN_MAX_HOLD = 720; // bars

// Deep-dip reversion.
const MR_LOOK = 480; // bars
const MR_Z_IN = -2.5;
const MR_Z_OUT = 1.0;
const MR_TP = 0.02; // +2% from the entry close
const MR_STOP = 0.025; // -2.5% from the entry close

// No new entries this close to the end of the window.
const NO_ENTRY_LAST_BARS = 60;

type Mode = 'ign' | 'mr';
interface Held {
  mode: Mode;
  entry: number; // entry close (raw price units; ratios are scale-free)
  peak: number; // highest close seen while holding
  bar: number; // seq of the entry bar
}

const closes: number[] = []; // raw close per bar, in order
let held: Held | null = null;
let scored = 0; // scored bars seen (warm-up batches excluded)

function mean(xs: readonly number[]): number {
  let s = 0;
  for (const x of xs) s += x;
  return s / xs.length;
}

function pstdev(xs: readonly number[], mu: number): number {
  let s = 0;
  for (const x of xs) {
    const d = x - mu;
    s += d * d;
  }
  return Math.sqrt(s / xs.length);
}

/** z-score of the latest close against the last MR_LOOK closes, or null. */
function zScore(): number | null {
  if (closes.length < MR_LOOK) return null;
  const w = closes.slice(closes.length - MR_LOOK);
  const mu = mean(w);
  const sd = pstdev(w, mu);
  if (sd === 0) return null;
  return (closes[closes.length - 1] - mu) / sd;
}

await runBars({
  onBatch(state: BarsState) {
    const bar = state.latest.get(SYMBOL);
    if (bar === undefined) return [];
    closes.push(Number(bar.c));
    if (state.warmingUp) return [];
    scored += 1;

    const pos = state.positions.get(SYMBOL);
    const close = Number(bar.c);
    const { caps, fees } = state.hello;
    const orders: (SellInput | BuyInput)[] = [];

    // --- exits: re-evaluated every bar from the live position ---
    if (pos !== undefined && held !== null) {
      if (close > held.peak) held.peak = close;
      let exit = false;
      if (held.mode === 'ign') {
        exit =
          close <= held.peak * (1 - IGN_TRAIL) ||
          close <= held.entry * (1 - IGN_STOP) ||
          state.seq - held.bar >= IGN_MAX_HOLD;
      } else {
        const z = zScore();
        exit =
          (z !== null && z >= MR_Z_OUT) ||
          close >= held.entry * (1 + MR_TP) ||
          close <= held.entry * (1 - MR_STOP);
      }
      if (exit) {
        orders.push({ side: 'sell', symbol: SYMBOL, qty: pos.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        held = null;
        return orders;
      }
      return [];
    }
    if (pos !== undefined && held === null) {
      // Holding a position we did not open (should not happen): sell it.
      orders.push({ side: 'sell', symbol: SYMBOL, qty: pos.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
      return orders;
    }

    // --- entries: none in the last bars of the window (1440 bars) ---
    if (scored > 1440 - NO_ENTRY_LAST_BARS) return [];
    if (state.cash < BigInt(fees.min_notional_quote_units)) return [];

    let mode: Mode | null = null;
    if (closes.length > IGN_LOOK) {
      const r = close / closes[closes.length - 1 - IGN_LOOK] - 1;
      if (r >= IGN_THRESHOLD) mode = 'ign';
    }
    if (mode === null) {
      const z = zScore();
      if (z !== null && z <= MR_Z_IN) mode = 'mr';
    }
    if (mode === null) return [];

    const room = state.weightRoom(SYMBOL);
    let slice = state.cash < room ? state.cash : room;
    if (slice < BigInt(fees.min_notional_quote_units)) return [];
    orders.push({ side: 'buy', symbol: SYMBOL, notional_quote_units: slice, max_slippage_bps: MAX_SLIPPAGE_BPS });
    held = { mode, entry: close, peak: close, bar: state.seq };
    return orders;
  },
});
