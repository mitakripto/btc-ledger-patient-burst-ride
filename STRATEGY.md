# Strategy

Score is final BTC multiplied by one minus the worst drawdown, so
sitting in BTC is a strong floor and exposure has to earn its
drawdown twice over: once in the final balance and once in the
drawdown factor. The bot therefore trades rarely and only on a
confirmed move.

- **Gate.** Once per 15-minute step, after the last asset's candle,
  rank ETH, SOL and RAY by their return against BTC over the last 16
  candles (4 hours). An asset qualifies only if that return is at
  least +2%, its last 4 candles are not falling, and the move was
  reasonably straight (efficiency ratio at least 0.3: net move over
  total path). The strongest qualifier becomes the intent for the
  next step.
- **Entry.** Buy 45% of total holdings in the chosen asset. Add a
  second 45% only if equity first rises 1% above entry equity, so
  full size is reserved for a move that is already working and a
  false start costs at most half size.
- **Exit.** Sell everything if equity falls 2% below entry equity,
  or if equity first rose 2% and then gives back 1.2% from its peak.
  No take-profit cap: a clean trend is allowed to run to the end,
  where the harness liquidates at the last close.
- **Limits.** At most two rides, at least 16 steps between an exit
  and the next entry, and no new entry after step 200 of 288, so a
  late signal cannot spend the remaining window recovering its fees.
- **Qualifying trade.** If no ride ever fills, buy the minimum 20%
  in ETH at step 264 and sell it on the next step, satisfying the
  one-filled-trade bar at the smallest possible cost.

The ledger is mirrored in exact integers (pBTC and 10^-12 asset
units) with the harness's own fill math: orders fill at the asset's
next candle open with a 0.3% fee, sells are sized off the decision
candle's close, and an order whose asset has no candle at the fill
step is treated as dead.

Parameters were chosen from backtests over roughly 400 historical
three-day windows of ETH/BTC, SOL/BTC and RAY/BTC 15-minute candles,
judged on the same final-times-(1-drawdown) score. In those windows
the median bot that stayed invested scored near 0.96 because the
drawdown factor taxes ordinary volatility; the gated pyramid kept a
near-cash floor in quiet windows while retaining a right tail above
1.03 in about 3% of windows. The practice window is not replayed:
the same causal rules run in every window.
