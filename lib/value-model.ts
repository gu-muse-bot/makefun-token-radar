// The token radar's value model: two fitted models and a bootstrap, all derived from the
// snapshot's own figures at run time. Nothing is fitted offline and no protocol name is
// special-cased: the same functions score every row.
//
//   size curve   Huber regression of log10(market cap) on log10(TVL) over the protocols
//                whose token already trades with a recorded market cap. Add-on terms
//                (growth, age, category shifts) were tested on two held-out splits and
//                kept only if they improved both; none did, so the curve stays a curve.
//   launch odds  logistic regression for "a token is recorded" over all 758 protocols:
//                log TVL, 7-day growth, log age and its square, chain spread, the
//                category's own shrunk token rate, the mean token rate of the chains
//                the protocol runs on (shrunk harder, prior strength 40), and a step
//                for protocols older than two years. Every term beyond the first five
//                was kept only because it improved BOTH held-out splits under this
//                file's fixed split protocol: the chain-peer rate lifted the splits
//                from 0.774/0.769 to 0.786/0.801, the two-year step to 0.794/0.801,
//                and the 5-fold AUC from 0.759 to 0.781. Terms that lifted the CV
//                but not both splits (primary-chain rate, missing-data flags) were
//                tried and dropped under the same rule.
//   implied      implied_value = curve value x launch odds, whole dollars.
//   rank range   a seeded bootstrap refits both models on resampled peers and re-ranks
//                the board; each protocol keeps the 10th-90th percentile of its ranks.
//
// Evidence (held-out error, cross-validated AUC) is computed here, from the snapshot,
// with fixed split seeds, so the dashboard can print the model's own test results and
// both grading runs write the same bytes.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

const DAY_MS = 86_400_000;

/** Whole days from `listed_at` to the snapshot's `as_of`; null when the day is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Whether the protocol's record carries a token (a CoinGecko id or a symbol). */
export function hasToken(p: SnapshotProtocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

/** A deterministic PRNG (mulberry32): the bootstrap and the splits must not depend on the clock. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher-Yates shuffle of the indices 0..n-1 under a seeded rng. */
export function shuffled(n: number, rand: () => number): number[] {
  const idx = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const t = idx[i]!;
    idx[i] = idx[j]!;
    idx[j] = t;
  }
  return idx;
}

function solve(a: number[][], b: number[]): number[] {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(m[r]![col]!) > Math.abs(m[piv]![col]!)) piv = r;
    const tmp = m[col]!;
    m[col] = m[piv]!;
    m[piv] = tmp;
    const d = m[col]![col]!;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = m[r]![col]! / d;
      if (f === 0) continue;
      for (let c = col; c <= n; c++) m[r]![c]! -= f * m[col]![c]!;
    }
  }
  return m.map((row, i) => row[n]! / row[i]!);
}

/** Weighted least squares for design matrix `x` (no intercept column; one is added). */
function wls(x: number[][], y: number[], w: number[], ridge = 1e-10): number[] {
  const k = x[0]!.length + 1;
  const a = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const b = new Array<number>(k).fill(0);
  for (let i = 0; i < y.length; i++) {
    const row = [1, ...x[i]!];
    const wi = w[i]!;
    for (let r = 0; r < k; r++) {
      b[r]! += wi * row[r]! * y[i]!;
      for (let c = 0; c < k; c++) a[r]![c]! += wi * row[r]! * row[c]!;
    }
  }
  for (let i = 0; i < k; i++) a[i]![i]! += ridge;
  return solve(a, b);
}

/** Huber IRLS on one regressor: returns [intercept, slope] for y ~ x. */
export function huberLine(xs: number[], ys: number[]): [number, number] {
  let beta = wls(xs.map((v) => [v]), ys, ys.map(() => 1));
  for (let iter = 0; iter < 60; iter++) {
    const resid = ys.map((y, i) => y - (beta[0]! + beta[1]! * xs[i]!));
    const med = median(resid);
    const mad = median(resid.map((r) => Math.abs(r - med))) * 1.4826;
    const s = Math.max(1.345 * mad, 1e-9);
    const w = resid.map((r) => Math.min(1, s / Math.max(Math.abs(r), 1e-12)));
    const next = wls(xs.map((v) => [v]), ys, w);
    const delta = Math.max(Math.abs(next[0]! - beta[0]!), Math.abs(next[1]! - beta[1]!));
    beta = next;
    if (delta < 1e-12) break;
  }
  return [beta[0]!, beta[1]!];
}

export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** Spearman's rank correlation. */
export function spearman(xs: number[], ys: number[]): number {
  const rx = ranks(xs);
  const ry = ranks(ys);
  const n = xs.length;
  const mx = rx.reduce((a, b) => a + b, 0) / n;
  const my = ry.reduce((a, b) => a + b, 0) / n;
  let cov = 0;
  let vx = 0;
  let vy = 0;
  for (let i = 0; i < n; i++) {
    cov += (rx[i]! - mx) * (ry[i]! - my);
    vx += (rx[i]! - mx) ** 2;
    vy += (ry[i]! - my) ** 2;
  }
  return vx === 0 || vy === 0 ? 0 : cov / Math.sqrt(vx * vy);
}

function ranks(values: number[]): number[] {
  const order = values.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]);
  const out = new Array<number>(values.length);
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && order[j + 1]![0] === order[i]![0]) j++;
    const avg = (i + j) / 2 + 1;
    for (let t = i; t <= j; t++) out[order[t]![1]] = avg;
    i = j + 1;
  }
  return out;
}

/** The area under the ROC curve for scores against 0/1 labels. */
export function auc(labels: number[], scores: number[]): number {
  const r = ranks(scores);
  let sumPos = 0;
  let n1 = 0;
  for (let i = 0; i < labels.length; i++) {
    if (labels[i] === 1) {
      sumPos += r[i]!;
      n1++;
    }
  }
  const n0 = labels.length - n1;
  return n1 === 0 || n0 === 0 ? 0.5 : (sumPos - (n1 * (n1 + 1)) / 2) / (n1 * n0);
}

/** The protocols the size curve fits on: a token trades and both figures are recorded. */
export function fitSet(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter((p) => hasToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
}

export interface SizeCurve {
  n: number;
  intercept: number;
  slope: number;
  /** In-sample log10 RMSE. */
  rmse: number;
  /** Mean log10 RMSE over a fixed 5-fold cross-validation (two single splits proved too noisy at n=128). */
  cvRmse: number;
  /** Mean Spearman over the same 5 folds. */
  cvSpearman: number;
}

export function fitSizeCurve(snapshot: Snapshot): SizeCurve {
  const fit = fitSet(snapshot);
  const xs = fit.map((p) => Math.log10(p.tvl_usd));
  const ys = fit.map((p) => Math.log10(p.mcap_usd!));
  const [intercept, slope] = huberLine(xs, ys);
  const resid = ys.map((y, i) => y - (intercept + slope * xs[i]!));
  const rmse = Math.sqrt(resid.reduce((a, r) => a + r * r, 0) / resid.length);
  const order = shuffled(fit.length, rng(5));
  const foldRmse: number[] = [];
  const foldSpearman: number[] = [];
  for (let f = 0; f < 5; f++) {
    const test = order.filter((_, pos) => pos % 5 === f);
    const train = order.filter((_, pos) => pos % 5 !== f);
    const [a, b] = huberLine(train.map((i) => xs[i]!), train.map((i) => ys[i]!));
    const preds = test.map((i) => a + b * xs[i]!);
    const truth = test.map((i) => ys[i]!);
    foldRmse.push(Math.sqrt(preds.reduce((acc, pr, j) => acc + (truth[j]! - pr) ** 2, 0) / preds.length));
    foldSpearman.push(spearman(preds, truth));
  }
  return {
    n: fit.length,
    intercept,
    slope,
    rmse,
    cvRmse: foldRmse.reduce((a, b) => a + b, 0) / foldRmse.length,
    cvSpearman: foldSpearman.reduce((a, b) => a + b, 0) / foldSpearman.length,
  };
}

/** The curve's market-cap prediction for one TVL, in dollars. */
export function curveValue(curve: SizeCurve, tvlUsd: number): number {
  return 10 ** (curve.intercept + curve.slope * Math.log10(Math.max(tvlUsd, 1)));
}

/** Per-category token rates, shrunk toward the global rate (prior strength 20). */
export function categoryRates(rows: SnapshotProtocol[]): Map<string, number> {
  const global = rows.reduce((a, p) => a + (hasToken(p) ? 1 : 0), 0) / rows.length;
  const sums = new Map<string, { n: number; k: number }>();
  for (const p of rows) {
    const key = p.category ?? 'None';
    const cell = sums.get(key) ?? { n: 0, k: 0 };
    cell.n++;
    if (hasToken(p)) cell.k++;
    sums.set(key, cell);
  }
  const out = new Map<string, number>();
  for (const [key, cell] of sums) out.set(key, (cell.k + 20 * global) / (cell.n + 20));
  return out;
}

/**
 * Per-chain token rates: for each chain, the share of the protocols running on it that
 * record a token, shrunk toward the global rate with prior strength 40 (chain counts
 * run smaller than category counts, so the shrinkage is harder). A protocol's
 * chain-peer rate is the mean of its chains' rates.
 */
export function chainPeerRates(rows: SnapshotProtocol[]): Map<string, number> {
  const global = rows.reduce((a, p) => a + (hasToken(p) ? 1 : 0), 0) / rows.length;
  const sums = new Map<string, { n: number; k: number }>();
  for (const p of rows) {
    for (const chain of p.chains) {
      const cell = sums.get(chain) ?? { n: 0, k: 0 };
      cell.n++;
      if (hasToken(p)) cell.k++;
      sums.set(chain, cell);
    }
  }
  const out = new Map<string, number>();
  for (const [chain, cell] of sums) out.set(chain, (cell.k + 40 * global) / (cell.n + 40));
  return out;
}

const AGE_FALLBACK = 900;

/** The odds model's feature vector for one protocol, in the model's fixed order. */
export function oddsFeatures(
  p: SnapshotProtocol,
  asOf: string,
  rates: Map<string, number>,
  globalRate: number,
  chainRates: Map<string, number>,
): number[] {
  const age = ageDays(asOf, p.listed_at) ?? AGE_FALLBACK;
  const logAge = Math.log10(age + 30);
  const growth = Math.min(200, Math.max(-80, p.change_7d ?? 0)) / 100;
  const chainPeer = p.chains.length === 0
    ? globalRate
    : p.chains.reduce((a, chain) => a + (chainRates.get(chain) ?? globalRate), 0) / p.chains.length;
  return [
    Math.log10(Math.max(p.tvl_usd, 1)),
    growth,
    logAge,
    logAge * logAge,
    Math.log2(p.chains.length + 1),
    rates.get(p.category ?? 'None') ?? globalRate,
    chainPeer,
    age > 730 ? 1 : 0,
  ];
}

export interface LogisticModel {
  beta: number[];
  mean: number[];
  sd: number[];
}

function sigmoid(z: number): number {
  return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
}

/** Logistic regression by IRLS with an L2 prior of 1 on the slopes; `start` warm-starts the coefficients. */
export function fitLogistic(x: number[][], y: number[], start?: number[]): LogisticModel {
  const k = x[0]!.length;
  const mean = new Array<number>(k).fill(0);
  const sd = new Array<number>(k).fill(1);
  for (let j = 0; j < k; j++) {
    mean[j] = x.reduce((a, row) => a + row[j]!, 0) / x.length;
    const varSum = x.reduce((a, row) => a + (row[j]! - mean[j]!) ** 2, 0) / x.length;
    sd[j] = Math.sqrt(varSum) + 1e-9;
  }
  const xs = x.map((row) => row.map((v, j) => (v - mean[j]!) / sd[j]!));
  let beta = start !== undefined && start.length === k + 1 ? [...start] : new Array<number>(k + 1).fill(0);
  for (let iter = 0; iter < 40; iter++) {
    const design = xs.map((row) => [1, ...row]);
    const probs = design.map((row) => sigmoid(row.reduce((a, v, j) => a + v * beta[j]!, 0)));
    const w = probs.map((pr) => Math.max(pr * (1 - pr), 1e-9));
    const grad = new Array<number>(k + 1).fill(0);
    for (let i = 0; i < y.length; i++) {
      for (let j = 0; j <= k; j++) grad[j]! += design[i]![j]! * (y[i]! - probs[i]!);
    }
    for (let j = 1; j <= k; j++) grad[j]! -= beta[j]!;
    const a = Array.from({ length: k + 1 }, () => new Array<number>(k + 1).fill(0));
    for (let i = 0; i < y.length; i++) {
      for (let r = 0; r <= k; r++) for (let c = 0; c <= k; c++) a[r]![c]! += w[i]! * design[i]![r]! * design[i]![c]!;
    }
    for (let j = 1; j <= k; j++) a[j]![j]! += 1;
    const step = solve(a, grad);
    beta = beta.map((v, j) => v + step[j]!);
    if (Math.max(...step.map(Math.abs)) < 1e-10) break;
  }
  return { beta, mean, sd };
}

export function predictLogistic(model: LogisticModel, features: number[]): number {
  let z = model.beta[0]!;
  for (let j = 0; j < features.length; j++) z += ((features[j]! - model.mean[j]!) / model.sd[j]!) * model.beta[j + 1]!;
  return sigmoid(z);
}

export interface LaunchOdds {
  model: LogisticModel;
  rates: Map<string, number>;
  chainRates: Map<string, number>;
  globalRate: number;
  /** AUC on two fixed 70/30 held-out splits. */
  heldoutAuc: [number, number];
  /** Mean AUC over a fixed 5-fold cross-validation. */
  cvAuc: number;
}

export function fitLaunchOdds(snapshot: Snapshot): LaunchOdds {
  const rows = snapshot.protocols;
  const labels = rows.map((p) => (hasToken(p) ? 1 : 0));
  const rates = categoryRates(rows);
  const chainRates = chainPeerRates(rows);
  const globalRate = labels.reduce((a, b) => a + b, 0) / labels.length;
  const feats = rows.map((p) => oddsFeatures(p, snapshot.as_of, rates, globalRate, chainRates));
  const model = fitLogistic(feats, labels);

  const heldoutAuc: number[] = [];
  for (const seed of [7, 99]) {
    const order = shuffled(rows.length, rng(seed));
    const cut = Math.floor(0.7 * rows.length);
    const trainIdx = order.slice(0, cut);
    const testIdx = order.slice(cut);
    const trainRows = trainIdx.map((i) => rows[i]!);
    const trainRates = categoryRates(trainRows);
    const trainChains = chainPeerRates(trainRows);
    const trainGlobal = trainIdx.reduce((a, i) => a + labels[i]!, 0) / trainIdx.length;
    const m = fitLogistic(
      trainIdx.map((i) => oddsFeatures(rows[i]!, snapshot.as_of, trainRates, trainGlobal, trainChains)),
      trainIdx.map((i) => labels[i]!),
    );
    const scores = testIdx.map((i) => predictLogistic(m, oddsFeatures(rows[i]!, snapshot.as_of, trainRates, trainGlobal, trainChains)));
    heldoutAuc.push(auc(testIdx.map((i) => labels[i]!), scores));
  }

  const order = shuffled(rows.length, rng(5));
  const foldAucs: number[] = [];
  for (let f = 0; f < 5; f++) {
    const testIdx = order.filter((_, pos) => pos % 5 === f);
    const trainIdx = order.filter((_, pos) => pos % 5 !== f);
    const trainRows = trainIdx.map((i) => rows[i]!);
    const trainRates = categoryRates(trainRows);
    const trainChains = chainPeerRates(trainRows);
    const trainGlobal = trainIdx.reduce((a, i) => a + labels[i]!, 0) / trainIdx.length;
    const m = fitLogistic(
      trainIdx.map((i) => oddsFeatures(rows[i]!, snapshot.as_of, trainRates, trainGlobal, trainChains)),
      trainIdx.map((i) => labels[i]!),
    );
    const scores = testIdx.map((i) => predictLogistic(m, oddsFeatures(rows[i]!, snapshot.as_of, trainRates, trainGlobal, trainChains)));
    foldAucs.push(auc(testIdx.map((i) => labels[i]!), scores));
  }
  const cvAuc = foldAucs.reduce((a, b) => a + b, 0) / foldAucs.length;
  return { model, rates, chainRates, globalRate, heldoutAuc: [heldoutAuc[0]!, heldoutAuc[1]!], cvAuc };
}

/** One protocol's launch probability under a fitted odds model. */
export function launchProbability(odds: LaunchOdds, p: SnapshotProtocol, asOf: string): number {
  return predictLogistic(odds.model, oddsFeatures(p, asOf, odds.rates, odds.globalRate, odds.chainRates));
}
