# BTC Ledger — Patient Burst Ride

Entry for the make.fun bounty
[BTC Ledger: Trade 3 Assets, Keep the Most BTC](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4).

A Node 22 program (`main.ts`) that reads one 15-minute candle line per
asset (ETH, SOL, RAY quoted in BTC) on stdin and answers each with a
hold, buy or sell decision. It waits in BTC for a confirmed +2%
four-hour move against BTC, enters at 45% of holdings, pyramids to
90% only after equity rises 1%, and exits on a -2% equity stop or a
trailing stop. See `STRATEGY.md` for the full rules and rationale.

Run it the way the grader does:

```sh
node main.ts < candles.ndjson
```
