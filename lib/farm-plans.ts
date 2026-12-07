// Farm plans: five concrete steps per protocol, derived from the protocol's own record —
// its category (the action), its first chain (the gas), its TVL (the position size) and
// its age (the qualifying window). Every step states what it costs and how long it takes;
// no step is a slogan and no protocol name is written by hand.

import type { SnapshotProtocol } from './value-model.ts';
import { ageDays } from './value-model.ts';

/** Gas class of a chain: mainnet is dear, L2s and Solana are cheap, the rest sit between. */
function gasFor(chain: string): { setup: string; weekly: string } {
  if (chain === 'Ethereum') return { setup: '$8–15 of ETH gas across the approvals and the first deposit', weekly: 'about $5 of gas a week' };
  if (chain === 'Solana') return { setup: 'under $0.10 of SOL fees for the whole setup', weekly: 'a few cents of fees a week' };
  if (['Arbitrum', 'Base', 'Optimism', 'zkSync Era', 'Linea', 'Scroll', 'Mantle', 'Blast', 'Mode', 'Ink', 'Plasma', 'Sonic', 'Berachain', 'BOB', 'Monad', 'Hyperliquid L1', 'Unichain'].includes(chain)) {
    return { setup: 'under $1 of gas across the approvals and the first deposit', weekly: 'about $0.30 of gas a week' };
  }
  return { setup: 'about $1–3 of gas across the approvals and the first deposit', weekly: 'about $1 of gas a week' };
}

/** The position size the plan works with, scaled to the protocol's own TVL. */
function capitalFor(tvl: number): number {
  if (tvl >= 1_000_000_000) return 250;
  if (tvl >= 250_000_000) return 150;
  if (tvl >= 50_000_000) return 100;
  return 50;
}

/** The qualifying window: younger protocols are farmed longer before any snapshot of activity. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 60;
  if (age < 365) return 45;
  if (age < 730) return 30;
  return 21;
}

interface CategoryAction {
  open: (name: string, chain: string, capital: number) => string;
  weekly: (name: string) => string;
}

const ACTIONS: Record<string, CategoryAction> = {
  'Dexs': {
    open: (n, c, k) => `Deposit $${k} of USDC into ${n} on ${c}, swap half into the pool's paired asset and add the pair as liquidity in the main pool.`,
    weekly: (n) => `Make two swaps of $25 or more through ${n} and re-check the position's range or share of the pool.`,
  },
  'Lending': {
    open: (n, c, k) => `Supply $${k} of USDC to ${n}'s main market on ${c}, then borrow about 30% of it once and repay within the week so both sides of the market see the wallet.`,
    weekly: (n) => `Adjust the supplied amount by $10–25 or roll the small borrow once, keeping the health factor above 2.`,
  },
  'Derivatives': {
    open: (n, c, k) => `Deposit $${k} of USDC as margin on ${n} (${c}) and open one small long and one small short on its main market, closing both the same day.`,
    weekly: (n) => `Trade about $100 of notional volume in two sessions, never leaving an open position larger than the deposit.`,
  },
  'CDP': {
    open: (n, c, k) => `Open a vault on ${n} (${c}) with $${k} of collateral at under 40% of the liquidation ratio and mint a small amount of its stablecoin.`,
    weekly: (n) => `Top the vault up or repay a slice of the minted debt once, keeping the collateral ratio in the safe band.`,
  },
  'Yield': {
    open: (n, c, k) => `Deposit $${k} of USDC into ${n}'s main vault on ${c} and keep the vault shares in the same wallet.`,
    weekly: (n) => `Claim any accrued rewards and restake or hold them; add $10 once a month so the balance keeps moving.`,
  },
  'Yield Aggregator': {
    open: (n, c, k) => `Deposit $${k} of USDC into ${n}'s flagship vault on ${c} and note the share price on the day you enter.`,
    weekly: (n) => `Compare the vault's share price with your entry note and claim rewards if the page offers them.`,
  },
  'Risk Curators': {
    open: (n, c, k) => `Deposit $${k} of USDC into a vault curated by ${n} on ${c} (its largest listed market first) and keep the vault shares.`,
    weekly: (n) => `Check the vault's allocation page once and move $10 between two of the curator's vaults if a new one opens.`,
  },
  'Onchain Capital Allocator': {
    open: (n, c, k) => `Deposit $${k} of USDC into ${n}'s main allocation vault on ${c} and keep the shares unencumbered in the wallet.`,
    weekly: (n) => `Claim any distributions and add a $10 top-up so the position shows continuing activity.`,
  },
  'RWA': {
    open: (n, c, k) => `Complete the platform's onboarding, then mint $${k} of ${n}'s yield-bearing asset on ${c} and hold it in the wallet.`,
    weekly: (n) => `Check the asset's published NAV or yield update and claim any distribution the page credits.`,
  },
  'Basis Trading': {
    open: (n, c, k) => `Deposit $${k} of USDC into ${n} on ${c} to take its delta-neutral position and note the funding rate it reports.`,
    weekly: (n) => `Compare the reported funding yield with your entry note and claim rewards if the page offers them.`,
  },
  'Staking Pool': {
    open: (n, c, k) => `Stake $${k} of the chain's staking asset through ${n} on ${c} and keep the liquid receipt token it returns.`,
    weekly: (n) => `Claim staking rewards once and restake them, or hold the receipt in a second protocol it lists.`,
  },
  'Chain': {
    open: (n, c, k) => `Bridge $${k} of USDC to ${c} and make the wallet's first transactions in ${n}'s own apps: one swap and one deposit.`,
    weekly: (n) => `Run two small transactions in the chain's own apps so the wallet shows a weekly cadence, not a single burst.`,
  },
};

const FALLBACK: CategoryAction = {
  open: (n, c, k) => `Deposit $${k} of USDC into ${n}'s main product on ${c} and keep the position open in the same wallet.`,
  weekly: (n) => `Make one qualifying action on ${n} — a deposit, a claim or a vote — so the week is not empty.`,
};

/** One protocol's five-step farm plan, each step a single string with its cost and its time. */
export function farmPlan(p: SnapshotProtocol, asOf: string): string[] {
  const chain = p.chains[0] ?? 'its main chain';
  const gas = gasFor(chain);
  const capital = capitalFor(p.tvl_usd);
  const hold = holdDaysFor(ageDays(asOf, p.listed_at));
  const action = ACTIONS[p.category ?? ''] ?? FALLBACK;
  const steps = [
    `Set up one fresh wallet for this farm, fund it on ${chain} with the position money plus a gas buffer, and keep its seed phrase offline. Cost: ${gas.setup}. Time: 10 minutes.`,
    `${action.open(p.name, chain, capital)} Cost: the $${capital} position plus gas inside the setup figure above. Time: 15 minutes.`,
    `${action.weekly(p.name)} Cost: ${gas.weekly}. Time: 10 minutes a week.`,
    `Hold the position for at least ${hold} days so the activity spans more than one weekly snapshot of the protocol's books. Cost: the $${capital} stays in the position; no new spend. Time: ${hold} days.`,
    `Each Friday, open ${p.name}'s own points or rewards page from its official site only, record the balance in a farm log, and never pay a third party to "unlock" a claim. Cost: nothing to check. Time: 5 minutes a week.`,
  ];
  return steps.map((s) => (s.length > 600 ? `${s.slice(0, 596)}...` : s));
}
