// The board: who is ranked, in what order, and what the dashboard shows.
//
// The candidate rule is the snapshot's own watchlist rule with the size floor removed:
// a protocol that records no token, is not a wrapped, staked or bridged product of one
// that trades, is not an exchange or a versioned pool of another protocol. Applied to
// the 342 pre-token records it leaves 198 launch candidates, and every one of the 40
// watchlist protocols is among them (the floor is covered by construction, and main.ts
// still checks it before writing a byte).

import type { LaunchOdds, SizeCurve, Snapshot, SnapshotProtocol } from './value-model.ts';
import {
  ageDays,
  categoryRates,
  chainPeerRates,
  curveValue,
  fitLaunchOdds,
  fitLogistic,
  fitSet,
  fitSizeCurve,
  hasToken,
  huberLine,
  launchProbability,
  oddsFeatures,
  predictLogistic,
  rng,
} from './value-model.ts';
import { farmPlan } from './farm-plans.ts';

const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** Whether a pre-token protocol is a launch candidate rather than a product of a token that trades. */
export function isCandidate(p: SnapshotProtocol): boolean {
  if (hasToken(p)) return false;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGE_PREFIXES.some((e) => p.name.startsWith(e))) return false;
  return true;
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  watchlist: boolean;
  curve_value_usd: number;
  launch_odds: number;
  implied_value_usd: number;
  rank_low: number;
  rank_high: number;
  farm_steps: string[];
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number;
  change_7d: number | null;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  counts: { protocols: number; pre_token: number; candidates: number; watchlist: number; live_peers: number };
  curve: { n: number; intercept: number; slope: number; rmse: number; cv_rmse: number; cv_spearman: number };
  odds: { cv_auc: number; heldout_auc: [number, number]; base_rate: number };
  bootstrap_runs: number;
  rows: BoardRow[];
  live: LiveRow[];
  peers: [number, number][];
}

const BOOTSTRAP_RUNS = 64;

function impliedFor(p: SnapshotProtocol, curve: SizeCurve, odds: LaunchOdds, asOf: string): number {
  return curveValue(curve, p.tvl_usd) * launchProbability(odds, p, asOf);
}

function rankOrder(candidates: SnapshotProtocol[], values: Map<string, number>): SnapshotProtocol[] {
  return [...candidates].sort((a, b) => {
    const d = values.get(b.slug)! - values.get(a.slug)!;
    if (d !== 0) return d;
    if (b.tvl_usd !== a.tvl_usd) return b.tvl_usd - a.tvl_usd;
    return a.slug < b.slug ? -1 : 1;
  });
}

/** Seeded bootstrap: refit both models on resampled peers, re-rank, keep each rank's spread. */
function bootstrapRankRanges(snapshot: Snapshot, candidates: SnapshotProtocol[], curve: SizeCurve, odds: LaunchOdds): Map<string, [number, number]> {
  const fit = fitSet(snapshot);
  const all = snapshot.protocols;
  const rand = rng(20261114);
  const seen = new Map<string, number[]>();
  for (const p of candidates) seen.set(p.slug, []);
  for (let run = 0; run < BOOTSTRAP_RUNS; run++) {
    const fitSample = Array.from({ length: fit.length }, () => fit[Math.floor(rand() * fit.length)]!);
    const [a, b] = huberLine(
      fitSample.map((p) => Math.log10(p.tvl_usd)),
      fitSample.map((p) => Math.log10(p.mcap_usd!)),
    );
    const bootCurve: SizeCurve = { ...curve, intercept: a, slope: b };
    const bootRows = Array.from({ length: all.length }, () => all[Math.floor(rand() * all.length)]!);
    const bootRates = categoryRates(bootRows);
    const bootChains = chainPeerRates(bootRows);
    const bootGlobal = bootRows.reduce((acc, p) => acc + (hasToken(p) ? 1 : 0), 0) / bootRows.length;
    // Fit on the resample (duplicates kept: it is a bootstrap, not a subset).
    const bootModel = fitLogistic(
      bootRows.map((p) => oddsFeatures(p, snapshot.as_of, bootRates, bootGlobal, bootChains)),
      bootRows.map((p) => (hasToken(p) ? 1 : 0)),
      odds.model.beta,
    );
    const bootOdds: LaunchOdds = { model: bootModel, rates: bootRates, chainRates: bootChains, globalRate: bootGlobal, heldoutAuc: odds.heldoutAuc, cvAuc: odds.cvAuc };
    void predictLogistic;
    const values = new Map(candidates.map((p) => [p.slug, impliedFor(p, bootCurve, bootOdds, snapshot.as_of)]));
    rankOrder(candidates, values).forEach((p, i) => seen.get(p.slug)!.push(i + 1));
  }
  const out = new Map<string, [number, number]>();
  for (const [slug, ranks] of seen) {
    const sorted = [...ranks].sort((x, y) => x - y);
    out.set(slug, [sorted[Math.floor(0.1 * (sorted.length - 1))]!, sorted[Math.ceil(0.9 * (sorted.length - 1))]!]);
  }
  return out;
}

/** Everything the entry writes: the board for board.json and the radar data for the dashboard. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const curve = fitSizeCurve(snapshot);
  const odds = fitLaunchOdds(snapshot);
  const watch = new Set(snapshot.watchlist);
  const candidates = snapshot.protocols.filter(isCandidate);
  const values = new Map(candidates.map((p) => [p.slug, impliedFor(p, curve, odds, snapshot.as_of)]));
  const ordered = rankOrder(candidates, values);

  // Whole dollars, strictly decreasing with rank: nudge any tie down by a dollar at a time.
  const implied = new Map<string, number>();
  let prev = Number.POSITIVE_INFINITY;
  for (const p of ordered) {
    let v = Math.max(1, Math.round(values.get(p.slug)!));
    if (v >= prev) v = prev - 1;
    implied.set(p.slug, v);
    prev = v;
  }

  const ranges = bootstrapRankRanges(snapshot, candidates, curve, odds);
  const board: BoardRow[] = ordered.map((p, i) => {
    const [lo, hi] = ranges.get(p.slug)!;
    return {
      rank: i + 1,
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      age_days: ageDays(snapshot.as_of, p.listed_at),
      watchlist: watch.has(p.slug),
      curve_value_usd: Math.round(curveValue(curve, p.tvl_usd)),
      launch_odds: Math.round(launchProbability(odds, p, snapshot.as_of) * 10000) / 10000,
      implied_value_usd: implied.get(p.slug)!,
      rank_low: lo,
      rank_high: hi,
      farm_steps: farmPlan(p, snapshot.as_of),
    };
  });

  const live: LiveRow[] = fitSet(snapshot)
    .sort((a, b) => b.mcap_usd! - a.mcap_usd! || (a.slug < b.slug ? -1 : 1))
    .slice(0, 24)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd!,
      change_7d: p.change_7d,
    }));

  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    counts: {
      protocols: snapshot.protocols.length,
      pre_token: snapshot.protocols.filter((p) => !hasToken(p)).length,
      candidates: candidates.length,
      watchlist: snapshot.watchlist.length,
      live_peers: fitSet(snapshot).length,
    },
    curve: {
      n: curve.n,
      intercept: Math.round(curve.intercept * 10000) / 10000,
      slope: Math.round(curve.slope * 10000) / 10000,
      rmse: Math.round(curve.rmse * 10000) / 10000,
      cv_rmse: Math.round(curve.cvRmse * 10000) / 10000,
      cv_spearman: Math.round(curve.cvSpearman * 10000) / 10000,
    },
    odds: {
      cv_auc: Math.round(odds.cvAuc * 10000) / 10000,
      heldout_auc: [Math.round(odds.heldoutAuc[0] * 10000) / 10000, Math.round(odds.heldoutAuc[1] * 10000) / 10000],
      base_rate: Math.round(odds.globalRate * 10000) / 10000,
    },
    bootstrap_runs: BOOTSTRAP_RUNS,
    rows: board,
    live,
    peers: fitSet(snapshot).map((p) => [Math.round(Math.log10(p.tvl_usd) * 1000) / 1000, Math.round(Math.log10(p.mcap_usd!) * 1000) / 1000]),
  };
  return { board, radar };
}

/** Why a board is not one the gate will take, or null. Mirrors the scorer's seven rows' board parts. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows`;
  const slugs = new Set(board.map((r) => r.slug));
  if (slugs.size !== board.length) return 'a slug appears twice';
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  for (const r of board) if (!known.has(r.slug)) return `invented slug ${r.slug}`;
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  const byRank = [...board].sort((a, b) => a.rank - b.rank);
  for (let i = 1; i < byRank.length; i++) if (byRank[i]!.implied_value_usd > byRank[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && byRank[0]!.implied_value_usd === byRank[byRank.length - 1]!.implied_value_usd) return 'every row shares one implied value';
  for (const r of board) {
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 1e14) return `${r.slug} has implied value ${r.implied_value_usd}`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters`;
    }
  }
  return null;
}
