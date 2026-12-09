// BTC Ledger bot: patient burst-ride with a pyramid add.
//
// The score is final BTC times (1 - worst drawdown), so idle BTC is a
// strong floor and every trade must earn its drawdown. This bot waits
// in BTC until one asset has risen at least 2% against BTC over the
// last 16 candles (4 hours) in a reasonably straight line, buys 45% of
// holdings, and adds another 45% only if equity first rises 1% — full
// size is reserved for a move that is already working. Exits are an
// equity stop at -2% from entry and a trailing stop that arms at +2%
// and gives back 1.2%. At most two rides. If no ride ever fires, one
// minimum-size ETH round trip near the end satisfies the one-trade bar.
//
// The ledger is mirrored in exact integers (pBTC, 10^-12 asset units)
// using the same fill math as the harness: orders decided on a candle
// fill at that asset's next candle open with a 0.3% fee.

type Asset = "ETH" | "SOL" | "RAY";
const ASSETS: Asset[] = ["ETH", "SOL", "RAY"];
const SCALE = 1_000_000_000_000n;
const STEP_MS = 900_000;

const GATE_LOOKBACK = 16;
const GATE_RETURN = 0.02;
const GATE_EFFICIENCY = 0.3;
const SHORT_LOOKBACK = 4;
const FIRST_SIZE = 45;
const ADD_SIZE = 45;
const ADD_AT = 0.01;
const STOP = 0.02;
const TRAIL_ARM = 0.02;
const TRAIL_GIVE = 0.012;
const MAX_RIDES = 2;
const COOLDOWN_STEPS = 16;
const LAST_ENTRY_STEP = 200;
const QUAL_STEP = 264;

interface Pending {
  action: "buy" | "sell";
  asset: Asset;
  pct: number;
  equityAtDecision: bigint;
  closeAtDecision: bigint;
  fillTime: number;
  isRide: boolean;
  isQual: boolean;
}

let cash: bigint = SCALE; // 1 BTC in pBTC
const quantity: Record<Asset, bigint> = { ETH: 0n, SOL: 0n, RAY: 0n };
const latestClose: Record<Asset, bigint> = { ETH: 0n, SOL: 0n, RAY: 0n };
const history: Record<Asset, number[]> = { ETH: [], SOL: [], RAY: [] };
let pending: Pending[] = [];

let firstTime: number | null = null;
let filledTrades = 0;
let rides = 0;
let heldAsset: Asset | null = null;
let entryEquity: bigint | null = null;
let peakEquity: bigint = SCALE;
let addedOnRide = false;
let exitPending = false;
let lastExitStep = -1_000_000;
let intent: { asset: Asset; step: number } | null = null;
let qualBought = false;
let qualSold = false;

function equity(): bigint {
  let total = cash;
  for (const a of ASSETS) {
    if (quantity[a] > 0n && latestClose[a] > 0n) {
      total += (quantity[a] * latestClose[a]) / SCALE;
    }
  }
  return total;
}

function investedValue(): bigint {
  let total = 0n;
  for (const a of ASSETS) {
    if (quantity[a] > 0n && latestClose[a] > 0n) {
      total += (quantity[a] * latestClose[a]) / SCALE;
    }
  }
  return total;
}

function applyFills(asset: Asset, time: number, open: bigint): void {
  const stillWaiting: Pending[] = [];
  for (const order of pending) {
    if (order.fillTime < time) {
      // The asset had no candle at the fill step: the order is dead.
      if (order.action === "sell") exitPending = false;
      continue;
    }
    if (order.asset !== asset || order.fillTime !== time) {
      stillWaiting.push(order);
      continue;
    }
    if (order.action === "buy") {
      const spend = (order.equityAtDecision * BigInt(order.pct)) / 100n;
      if (spend <= cash && open > 0n) {
        const afterFee = (spend * 9970n) / 10000n;
        const bought = (afterFee * SCALE) / open;
        if (bought > 0n) {
          cash -= spend;
          quantity[asset] += bought;
          filledTrades += 1;
          if (order.isRide && heldAsset === null) {
            heldAsset = asset;
            entryEquity = order.equityAtDecision;
            peakEquity = order.equityAtDecision;
            addedOnRide = false;
          }
          if (order.isQual) qualBought = true;
        }
      }
    } else {
      if (quantity[asset] > 0n && order.closeAtDecision > 0n) {
        const wanted =
          ((order.equityAtDecision * BigInt(order.pct)) / 100n * SCALE) /
          order.closeAtDecision;
        const sold = wanted >= quantity[asset] ? quantity[asset] : wanted;
        if (sold > 0n) {
          const gross = (sold * open) / SCALE;
          cash += (gross * 9970n) / 10000n;
          quantity[asset] -= sold;
          filledTrades += 1;
          if (order.isQual) qualSold = true;
          if (quantity[asset] === 0n && heldAsset === asset) {
            heldAsset = null;
            entryEquity = null;
            exitPending = false;
            lastExitStep = Math.round((time - (firstTime ?? time)) / STEP_MS);
          }
        }
      }
      exitPending = false;
    }
  }
  pending = stillWaiting;
}

function lookbackReturn(asset: Asset, lookback: number): number | null {
  const h = history[asset];
  if (h.length <= lookback) return null;
  return h[h.length - 1] / h[h.length - 1 - lookback] - 1;
}

function efficiency(asset: Asset, lookback: number): number {
  const h = history[asset];
  if (h.length <= lookback) return 0;
  const window = h.slice(h.length - lookback - 1);
  let path = 0;
  for (let i = 1; i < window.length; i++) {
    path += Math.abs(window[i] / window[i - 1] - 1);
  }
  if (path === 0) return 0;
  return Math.abs(window[window.length - 1] / window[0] - 1) / path;
}

function chooseIntent(step: number): void {
  intent = null;
  if (heldAsset !== null || exitPending) return;
  if (step < GATE_LOOKBACK || step > LAST_ENTRY_STEP) return;
  if (rides >= MAX_RIDES) return;
  if (step - lastExitStep < COOLDOWN_STEPS) return;
  let best: { asset: Asset; strength: number } | null = null;
  for (const asset of ASSETS) {
    const mid = lookbackReturn(asset, GATE_LOOKBACK);
    const short = lookbackReturn(asset, SHORT_LOOKBACK);
    if (mid === null || short === null) continue;
    if (mid < GATE_RETURN || short < 0) continue;
    if (efficiency(asset, GATE_LOOKBACK) < GATE_EFFICIENCY) continue;
    if (best === null || mid > best.strength) {
      best = { asset, strength: mid };
    }
  }
  if (best !== null) intent = { asset: best.asset, step };
}

function decide(asset: Asset, step: number, time: number): string {
  const eq = equity();
  if (heldAsset !== null && eq > peakEquity) peakEquity = eq;

  // Exit and pyramid decisions happen on the held asset's own line.
  if (heldAsset === asset && entryEquity !== null && !exitPending) {
    const entry = Number(entryEquity);
    const now = Number(eq);
    const peak = Number(peakEquity);
    const stopHit = now <= entry * (1 - STOP);
    const trailHit =
      peak >= entry * (1 + TRAIL_ARM) && now <= peak * (1 - TRAIL_GIVE);
    if (stopHit || trailHit) {
      pending.push({
        action: "sell",
        asset,
        pct: 100,
        equityAtDecision: eq,
        closeAtDecision: latestClose[asset],
        fillTime: time + STEP_MS,
        isRide: false,
        isQual: false,
      });
      exitPending = true;
      return JSON.stringify({ action: "sell", pct: 100 });
    }
    if (!addedOnRide && now >= entry * (1 + ADD_AT)) {
      addedOnRide = true;
      pending.push({
        action: "buy",
        asset,
        pct: ADD_SIZE,
        equityAtDecision: eq,
        closeAtDecision: latestClose[asset],
        fillTime: time + STEP_MS,
        isRide: false,
        isQual: false,
      });
      return JSON.stringify({ action: "buy", pct: ADD_SIZE });
    }
    return JSON.stringify({ action: "hold" });
  }

  // Qualifying minimum trade if no ride ever filled. A ride order that
  // died on a missing candle must not leave the entry tradeless.
  if (asset === "ETH" && heldAsset === null && investedValue() === 0n) {
    if (step === QUAL_STEP && filledTrades === 0 && !qualBought) {
      pending.push({
        action: "buy",
        asset,
        pct: 20,
        equityAtDecision: eq,
        closeAtDecision: latestClose[asset],
        fillTime: time + STEP_MS,
        isRide: false,
        isQual: true,
      });
      return JSON.stringify({ action: "buy", pct: 20 });
    }
    if (step === QUAL_STEP + 1 && qualBought && !qualSold) {
      pending.push({
        action: "sell",
        asset,
        pct: 100,
        equityAtDecision: eq,
        closeAtDecision: latestClose[asset],
        fillTime: time + STEP_MS,
        isRide: false,
        isQual: true,
      });
      return JSON.stringify({ action: "sell", pct: 100 });
    }
  }

  if (intent !== null && step > intent.step + 1) intent = null;

  // Execute yesterday's intent on the chosen asset's line.
  if (
    intent !== null &&
    intent.asset === asset &&
    step === intent.step + 1 &&
    heldAsset === null &&
    investedValue() === 0n
  ) {
    intent = null;
    rides += 1;
    pending.push({
      action: "buy",
      asset,
      pct: FIRST_SIZE,
      equityAtDecision: eq,
      closeAtDecision: latestClose[asset],
      fillTime: time + STEP_MS,
      isRide: true,
      isQual: false,
    });
    return JSON.stringify({ action: "buy", pct: FIRST_SIZE });
  }

  // Rank the field once per step, on the last asset's line, so every
  // asset's history is equally fresh when the choice is made.
  if (asset === "RAY") chooseIntent(step);
  return JSON.stringify({ action: "hold" });
}

let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk: string) => {
  buffer += chunk;
  let newline = buffer.indexOf("\n");
  while (newline >= 0) {
    const line = buffer.slice(0, newline).trim();
    buffer = buffer.slice(newline + 1);
    newline = buffer.indexOf("\n");
    if (line.length === 0) continue;
    let answer = JSON.stringify({ action: "hold" });
    try {
      const candle = JSON.parse(line) as {
        asset: Asset;
        t: number;
        open: string;
        close: string;
      };
      const asset = candle.asset;
      if (ASSETS.includes(asset)) {
        if (firstTime === null) firstTime = candle.t;
        const step = Math.round((candle.t - firstTime) / STEP_MS);
        applyFills(asset, candle.t, BigInt(candle.open));
        latestClose[asset] = BigInt(candle.close);
        history[asset].push(Number(candle.close));
        answer = decide(asset, step, candle.t);
      }
    } catch {
      answer = JSON.stringify({ action: "hold" });
    }
    process.stdout.write(answer + "\n");
  }
});
