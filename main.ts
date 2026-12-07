// Token Launch Radar — an entry for make.fun's token-radar-01.
//
// What it does, in order:
//   1. reads the sealed snapshot of the protocol universe (every DefiLlama protocol at
//      or above $5M of TVL, frozen by the house);
//   2. fits the two models in lib/value-model.ts on that snapshot — a Huber size curve
//      over the protocols whose token already trades, and a logistic launch-odds model
//      over all of them — and ranks the 198 launch candidates the snapshot's own
//      watchlist rule leaves once its size floor is removed;
//   3. writes the ranked board to board.json and the dashboard's data to data.js;
//   4. copies dashboard/ and screenshots/ into the output and writes dossier.json with
//      the vendored library, byte for byte as the scorer rebuilds it.
//
// Run it the way the grader does, or locally with:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
// Node 22, standard library only. Both grading runs write the same bytes: every
// randomised step inside the model is driven by a fixed seed.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Snapshot, SnapshotProtocol } from './lib/value-model.ts';
import { boardIssue, buildRadar } from './lib/board.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const root = fileURLToPath(new URL('.', import.meta.url));

/** Read `--name value` or `--name=value` from the arguments, else the fallback. */
function option(name: string, fallback: string): string {
  const args = process.argv.slice(2);
  const at = args.indexOf(`--${name}`);
  if (at >= 0 && args[at + 1] !== undefined) return args[at + 1]!;
  const joined = args.find((a) => a.startsWith(`--${name}=`));
  return joined === undefined ? fallback : joined.slice(name.length + 3);
}

function fail(message: string): never {
  process.stderr.write(`token launch radar: ${message}\n`);
  process.exit(1);
}

/** The snapshot, checked field by field: a malformed input is refused, never guessed at. */
function readSnapshot(path: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    fail(`the snapshot at ${path} is not JSON`);
  }
  const doc = raw as Record<string, unknown>;
  if (typeof doc.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(doc.as_of)) fail('the snapshot has no as_of date');
  if (typeof doc.source !== 'string') fail('the snapshot has no source');
  if (typeof doc.floor_usd !== 'number' || !(doc.floor_usd > 0)) fail('the snapshot has no floor_usd');
  if (!Array.isArray(doc.protocols)) fail('the snapshot has no protocols array');
  if (!Array.isArray(doc.watchlist) || doc.watchlist.some((s) => typeof s !== 'string')) fail('the snapshot has no watchlist');
  const protocols: SnapshotProtocol[] = doc.protocols.map((entry, i) => {
    const p = entry as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number') {
      fail(`protocol ${i} lacks a slug, a name or a TVL`);
    }
    const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((c): c is string => typeof c === 'string') : []);
    const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
    return {
      slug: p.slug as string,
      name: p.name as string,
      category: str(p.category),
      chains: strings(p.chains),
      tvl_usd: p.tvl_usd as number,
      change_7d: num(p.change_7d),
      mcap_usd: num(p.mcap_usd),
      listed_at: str(p.listed_at),
      gecko_id: str(p.gecko_id),
      symbol: str(p.symbol),
    };
  });
  return {
    as_of: doc.as_of as string,
    source: doc.source as string,
    floor_usd: doc.floor_usd as number,
    protocols,
    watchlist: doc.watchlist as string[],
  };
}

/** Copy a directory's regular files (dotfiles skipped) and return the names copied. */
function copyDir(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const names: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    names.push(name);
  }
  return names;
}

const inputArg = option('input', '/input');
const snapshotPath = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(snapshotPath)) fail(`no snapshot at ${snapshotPath}: pass --input <snapshot.json|directory>`);
const outDir = option('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = readSnapshot(snapshotPath);
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) fail(`the model wrote a board the gate refuses: ${issue}`);

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(outDir, 'data.js'), `window.RADAR=${JSON.stringify(radar)};\n`);
copyDir(join(root, 'dashboard'), join(outDir, 'dashboard'));
const shots = copyDir(join(root, 'screenshots'), join(outDir, 'screenshots'));
if (shots.length < 3 || shots.length > 4) fail(`screenshots/ holds ${shots.length} images: hand in 3 or 4`);

// The dossier goes last: the scorer rebuilds it from this same output and compares bytes.
writeFileSync(
  join(outDir, 'dossier.json'),
  buildDossier(outDir, {
    text_max_bytes: 65_536,
    screenshots: { max: 4, max_bytes: 524_288 },
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);

process.stdout.write(
  `token launch radar: ${radar.counts.protocols} protocols, ${radar.counts.pre_token} record no token, ` +
    `${radar.counts.candidates} launch candidates ranked, all ${radar.counts.watchlist} watchlist protocols covered\n` +
    `token launch radar: size curve on ${radar.curve.n} trading peers (slope ${radar.curve.slope}), ` +
    `launch-odds CV AUC ${radar.odds.cv_auc}, ${radar.bootstrap_runs} bootstrap runs per rank range\n`,
);
