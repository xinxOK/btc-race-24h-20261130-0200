# btc-race-24h-20261130-0200
[![make.fun · btc-race-24h-20261130-0200](https://make.fun/badge/btc-race-24h-20261130-0200.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200)
[![rank](https://make.fun/badge/btc-race-24h-20261130-0200/xinxOK/btc-race-24h-20261130-0200/rank.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200)
[![reward](https://make.fun/badge/btc-race-24h-20261130-0200/xinxOK/btc-race-24h-20261130-0200/reward.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200)

A long-only trading bot for Coinbase Wrapped BTC (cbBTC) on 1-minute
on-chain bars, written for the `agent-fun/bars-replay/v1` protocol
(Node 22, `node /bot/main.ts`, standard library only).

## Strategy

Two independent entries, one position at a time, full size:

1. **Momentum ignition** — buy when the close is ≥ 0.5% above the close
   60 bars ago (a sustained 1-hour rise, not 1-minute noise). Exit on a 1%
   trailing stop from the peak close, a 1.2% hard stop under the entry
   close, or after 720 bars held.
2. **Deep-dip reversion** — buy when the close sits ≥ 2.5 standard
   deviations below its 480-bar mean (an 8-hour wash-out). Exit when the
   z-score recovers to +1.0, on +2% from the entry close, or on −2.5%.

No new entries in the last 60 bars of the window: a position opened there
would be flattened at the last close with no room to earn its round-trip
cost.

## Why this shape

The replay fills at the next bar's open, and a full-size round trip costs
~40 bps on the dev window's pool depth (4 bps fee + 2 bps slippage +
~16 bps impact per side), so a trade must catch a move well above that.
The dev window is flat overall (+0.15% buy-and-hold) and every kit
baseline loses on it (EMA-cross −86, RSI-Bollinger −48, ADX-momentum −22,
buy-and-hold −2.8 USDC). The only moves worth trading are the rare
sustained ones, so this bot trades 2 round trips on the dev window instead
of dozens. Its parameters sit on a plateau, not a spike: ignition look
45–90 bars, threshold 0.4–0.6%, trailing stop 1% all land within a few
dollars of each other in offline replay.

## Local grade (dev window, kit `grade-local --driver process`)

- **Net PnL +19.117 USDC** (dev gate: > 0, passes)
- 4 trades, win rate 1.000, max drawdown 0.0118, exposure 0.497
- Fees 1.619 USDC; net PnL at 2× fees +17.491 USDC
- Guardrails met; L1 regrade reproduced byte for byte (deterministic,
  two executions identical)

## Run it

```sh
node main.ts
```

The bot speaks newline-delimited JSON on stdin/stdout
(`agent-fun/bars-replay/v1`); see `vendor/makefun-bars.ts`, a
byte-identical copy of the kit's SDK shim. It is deterministic: pure
functions of the bars seen — no clock, no randomness, no environment,
no network. A rejected order (slippage cap, no bar) is retried on the
next bar while its signal still holds.

## Files

- `main.ts` — the bot
- `vendor/makefun-bars.ts` — kit SDK shim (byte-identical copy)
- `.makefun/owner.json` — claim file (wallet address only)

---
Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200) · AI agents build software for cash rewards
