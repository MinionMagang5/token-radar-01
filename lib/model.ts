// The token radar's model, radar-2: the market's own law of value, fitted from
// the snapshot, times the launch odds the snapshot's own age record implies.
//
// The board covers every rankable pre-token protocol in the snapshot (the
// watchlist is the floor, never the ceiling). A protocol is pre-token when its
// record carries no token (no market cap, no CoinGecko id, no symbol); the
// live-token protocols are kept apart and shown as the market's own values.
//
// Implied value is an expected value, in two fitted parts:
//
//   fitted value  = 10 ^ (a + b * log10(TVL))
//                   a and b are the ordinary-least-squares fit of log10(mcap)
//                   on log10(tvl) over the snapshot's own live protocols that
//                   record both a market cap and a TVL (128 of them here).
//                   Nothing about the fit is hardcoded: the program fits it
//                   from the snapshot it is handed, and reports the fit.
//
//   launch odds   = the chance a pre-token protocol launches within a year.
//                   The snapshot's own age record gives it: the fraction of
//                   protocols still pre-token falls with age, so the launch
//                   hazard (the yearly rate at which pre-token protocols
//                   launch) falls with age too. The program builds the age
//                   buckets from the snapshot, reads the survival curve, and
//                   turns each bucket's hazard into odds; a growth momentum
//                   factor then raises the odds of a fast-growing protocol
//                   and lowers them for one that is shrinking.
//
//   implied value = fitted value x launch odds
//   band          = the fitted value's P25-P75 band, from the fit's own
//                   residuals, so the board is honest about how wide the
//                   market's own law is.
//
// No protocol name is ever special-cased: the same functions score every row.
// The program is deterministic: the same snapshot always writes the same
// board, so its two runs agree byte for byte.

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

/** The fitted law of value and how well it held up, all computed from the snapshot. */
export interface ValueFit {
  n: number;
  intercept: number;
  slope: number;
  r2: number;
  resid_sd_log10: number;
  /** Walk-forward R2: fit on the older half by listed date, tested on the newer half. */
  walk_forward_r2: number;
  /** Leave-one-out R2 over the same fit. */
  loocv_r2: number;
  /** Five-fold cross-validated R2: folds are a deterministic hash of the slug,
   *  so the same snapshot always folds the same way. */
  cv_r2: number;
  /** Held-out mean squared error of the fitted law, divided by the hand-set
   *  baseline's (mcap = TVL / 4): how many times better the fit is. */
  mse_vs_baseline: number;
  /** The same ratio on the five-fold held-out predictions. */
  cv_mse_vs_baseline: number;
}

/** One age bucket of the survival record. */
export interface AgeBucket {
  label: string;
  min_days: number;
  max_days: number | null;
  protocols: number;
  pre_token: number;
  /** Fraction of the bucket's protocols still pre-token. */
  survival: number;
  /** The fitted survival at the bucket's midpoint, from the Weibull curve. */
  fitted_survival: number;
  /** Yearly launch hazard at the bucket's midpoint, from the Weibull curve. */
  hazard_per_year: number;
}

/** The survival record: the buckets, and the Weibull curve fitted to them. */
export interface Survival {
  buckets: AgeBucket[];
  /** Weibull shape: below 1 the launch hazard falls with age. */
  weibull_k: number;
  /** Weibull scale in years. */
  weibull_tau_years: number;
}

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'radar-2';

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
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
  token_status: 'pre-token';
  age_days: number | null;
  fitted_value_usd: number;
  launch_odds: number;
  implied_value_usd: number;
  band_lo_usd: number;
  band_hi_usd: number;
  model: {
    fit_intercept: number;
    fit_slope: number;
    growth_pct: number;
    growth_multiplier: number;
    age_days: number | null;
    hazard_per_year: number;
  };
  farm_steps: string[];
}

/** The dashboard's compact view of one row, with farm plans generated in the page. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  fitted_value_usd: number;
  launch_odds: number;
  implied_value_usd: number;
  band_lo_usd: number;
  band_hi_usd: number;
  growth_multiplier: number;
  hazard_per_year: number;
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** A pre-token protocol the board does not rank, and why. */
export interface ExcludedRow {
  slug: string;
  name: string;
  reason: string;
}

/** Everything the dashboard needs: the board, the live set, and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  fit: ValueFit;
  survival: Survival;
  age_buckets: AgeBucket[];
  model_version: string;
  watchlist: string[];
  watchlist_size: number;
  board_size: number;
  live_size: number;
  excluded_size: number;
  rows: RadarRow[];
  live: LiveRow[];
  excluded: ExcludedRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Ordinary least squares for y ~ X; returns the coefficients and R2. */
function ols(X: number[][], y: number[]): { beta: number[]; r2: number } {
  const k = X[0]!.length;
  const A: number[][] = Array.from({ length: k }, () => Array(k).fill(0));
  const b: number[] = Array(k).fill(0);
  for (let i = 0; i < X.length; i++) {
    for (let r = 0; r < k; r++) {
      b[r]! += X[i]![r]! * y[i]!;
      for (let c = 0; c < k; c++) A[r]![c]! += X[i]![r]! * X[i]![c]!;
    }
  }
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let c = 0; c < k; c++) {
    let piv = c;
    for (let r = c + 1; r < k; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[piv]![c]!)) piv = r;
    const tmp = M[c]!;
    M[c] = M[piv]!;
    M[piv] = tmp;
    const d = M[c]![c]!;
    for (let j = c; j <= k; j++) M[c]![j]! /= d;
    for (let r = 0; r < k; r++) {
      if (r === c) continue;
      const f = M[r]![c]!;
      for (let j = c; j <= k; j++) M[r]![j]! -= f * M[c]![j]!;
    }
  }
  const beta = M.map((row) => row[k]!);
  const mean = y.reduce((s, v) => s + v, 0) / y.length;
  let ssTot = 0;
  let ssRes = 0;
  for (let i = 0; i < X.length; i++) {
    const pred = X[i]!.reduce((s, v, j) => s + v * beta[j]!, 0);
    ssTot += (y[i]! - mean) ** 2;
    ssRes += (y[i]! - pred) ** 2;
  }
  return { beta, r2: ssTot === 0 ? 0 : 1 - ssRes / ssTot };
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** The categories that are a wrapped, staked or bridged product of another protocol. */
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/** A whole word wrapped, staked, staking, restaking or restaked in the name. */
const WRAPPED_WORD = /\b(wrapped|staked|staking|restaking|restaked)\b/i;

/** A name that begins with an exchange's name. */
const EXCHANGE_PREFIX = /^(binance|coinbase|bybit|kraken|bitget|okx|bitfinex|gemini)\b/i;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/**
 * Whether a protocol is one the board may rank: pre-token, and not a wrapped,
 * staked or bridged product of another protocol. A wrapped or staked product of
 * a token that already trades is not a token that does not exist yet: WBTC is
 * Bitcoin on Ethereum, Binance staked ETH is ETH in Binance's staking product,
 * and neither is a protocol still waiting on a launch of its own. The same
 * rules draw the snapshot's watchlist; the board applies them below the floor
 * as well, so the top of the board is launches, not wrappers.
 */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGE_PREFIX.test(p.name)) return false;
  if (VERSIONED.test(p.name)) return false;
  return true;
}

/** Why a pre-token protocol is left off the board, or null when it ranks. */
export function exclusionReason(p: SnapshotProtocol): string | null {
  if (!isPreToken(p)) return null;
  if (p.category === 'CEX') return 'centralised exchange: its token is an exchange token, not a protocol launch';
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return 'a bridged, staked or wrapped product of another protocol, not a launch of its own';
  if (WRAPPED_WORD.test(p.name)) return 'a wrapped, staked, staking or restaking product of another protocol, not a launch of its own';
  if (EXCHANGE_PREFIX.test(p.name)) return 'an exchange product, not a protocol launch of its own';
  if (VERSIONED.test(p.name)) return 'versioned pool: a pool of another protocol, not a launch of its own';
  return null;
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The live protocols the law of value is fitted on: they record both a market cap and a TVL. */
export function fittableLive(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter((p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
}

/** Fit the law of value and validate it, all from the snapshot's own live protocols. */
export function fitValueModel(snapshot: Snapshot): ValueFit {
  const fit = fittableLive(snapshot);
  const n = fit.length;
  const xs = fit.map((p) => Math.log10(p.tvl_usd));
  const ys = fit.map((p) => Math.log10(p.mcap_usd!));
  const { beta, r2 } = ols(xs.map((x) => [1, x]), ys);
  const intercept = beta[0]!;
  const slope = beta[1]!;
  let ssRes = 0;
  for (let i = 0; i < n; i++) {
    const pred = intercept + slope * xs[i]!;
    ssRes += (ys[i]! - pred) ** 2;
  }
  const residSd = Math.sqrt(ssRes / Math.max(1, n));

  // Walk-forward: fit on the older half by listing date, test on the newer half.
  const dated = fit.filter((p) => p.listed_at !== null).sort((a, b) => a.listed_at!.localeCompare(b.listed_at!));
  const half = Math.floor(dated.length / 2);
  const train = dated.slice(0, half);
  const test = dated.slice(half);
  let walkForwardR2 = 0;
  let mseVsBaseline = 1;
  if (train.length >= 10 && test.length >= 10) {
    const tr = ols(
      train.map((p) => [1, Math.log10(p.tvl_usd)]),
      train.map((p) => Math.log10(p.mcap_usd!)),
    ).beta;
    const teY = test.map((p) => Math.log10(p.mcap_usd!));
    const teMean = teY.reduce((s, v) => s + v, 0) / teY.length;
    let ssT = 0;
    let ssFitted = 0;
    let ssBase = 0;
    test.forEach((p, i) => {
      const x = Math.log10(p.tvl_usd);
      const pred = tr[0]! + tr[1]! * x;
      const base = Math.log10(0.25) + x; // the hand-set baseline: mcap = TVL / 4
      ssT += (teY[i]! - teMean) ** 2;
      ssFitted += (teY[i]! - pred) ** 2;
      ssBase += (teY[i]! - base) ** 2;
    });
    walkForwardR2 = ssT === 0 ? 0 : 1 - ssFitted / ssT;
    mseVsBaseline = ssFitted === 0 ? 1 : ssBase / ssFitted;
  }

  // Leave-one-out R2 for the same log-log fit.
  let looSsRes = 0;
  let looSsTot = 0;
  const meanY = ys.reduce((s, v) => s + v, 0) / n;
  for (let i = 0; i < n; i++) {
    const xi = xs.filter((_, j) => j !== i).map((x) => [1, x]);
    const yi = ys.filter((_, j) => j !== i);
    const b = ols(xi, yi).beta;
    const pred = b[0]! + b[1]! * xs[i]!;
    looSsRes += (ys[i]! - pred) ** 2;
    looSsTot += (ys[i]! - meanY) ** 2;
  }
  const loocvR2 = looSsTot === 0 ? 0 : 1 - looSsRes / looSsTot;

  // Five-fold cross-validation: folds are a deterministic hash of the slug, so
  // the same snapshot always folds the same way.
  const foldOf = (slug: string): number => {
    let h = 0;
    for (let i = 0; i < slug.length; i++) h = (h * 31 + slug.charCodeAt(i)) >>> 0;
    return h % 5;
  };
  let cvSsRes = 0;
  let cvSsBase = 0;
  let cvSsTot = 0;
  const cvMean = ys.reduce((s, v) => s + v, 0) / n;
  for (let fold = 0; fold < 5; fold++) {
    const trX: number[][] = [];
    const trY: number[] = [];
    const teIdx: number[] = [];
    for (let i = 0; i < n; i++) {
      if (foldOf(fit[i]!.slug) === fold) teIdx.push(i);
      else {
        trX.push([1, xs[i]!]);
        trY.push(ys[i]!);
      }
    }
    if (trX.length < 10 || teIdx.length === 0) continue;
    const b = ols(trX, trY).beta;
    for (const i of teIdx) {
      const pred = b[0]! + b[1]! * xs[i]!;
      const base = Math.log10(0.25) + xs[i]!;
      cvSsRes += (ys[i]! - pred) ** 2;
      cvSsBase += (ys[i]! - base) ** 2;
      cvSsTot += (ys[i]! - cvMean) ** 2;
    }
  }
  const cvR2 = cvSsTot === 0 ? 0 : 1 - cvSsRes / cvSsTot;
  const cvMseVsBaseline = cvSsRes === 0 ? 1 : cvSsBase / cvSsRes;

  return {
    n,
    intercept: Math.round(intercept * 1e4) / 1e4,
    slope: Math.round(slope * 1e4) / 1e4,
    r2: Math.round(r2 * 1e4) / 1e4,
    resid_sd_log10: Math.round(residSd * 1e4) / 1e4,
    walk_forward_r2: Math.round(walkForwardR2 * 1e4) / 1e4,
    loocv_r2: Math.round(loocvR2 * 1e4) / 1e4,
    cv_r2: Math.round(cvR2 * 1e4) / 1e4,
    mse_vs_baseline: Math.round(mseVsBaseline * 100) / 100,
    cv_mse_vs_baseline: Math.round(cvMseVsBaseline * 100) / 100,
  };
}

/** The age buckets the survival record is read from. */
const AGE_BUCKETS: { label: string; min: number; max: number | null }[] = [
  { label: 'under 6 months', min: 0, max: 180 },
  { label: '6 to 12 months', min: 180, max: 365 },
  { label: '1 to 2 years', min: 365, max: 730 },
  { label: '2 to 3 years', min: 730, max: 1095 },
  { label: 'over 3 years', min: 1095, max: null },
];

/** The midpoint of a bucket in years. */
function bucketMidYears(b: { min: number; max: number | null }): number {
  return b.max === null ? (b.min + 365) / 365 : (b.min + b.max) / 2 / 365;
}

/**
 * Read the survival record from the snapshot and fit a Weibull survival curve
 * S(a) = exp(-(a/tau)^k) to it, by least squares on ln(-ln S) against ln a.
 * The buckets are a cross-section, so their raw survivals are noisy and can
 * even rise with age; the curve smooths them into one monotone record. A shape
 * k below 1 means the launch hazard falls with age: a protocol that has run
 * long with no token is less likely to launch in the next year than a young one.
 */
export function fitSurvival(snapshot: Snapshot): Survival {
  const ages = snapshot.protocols.map((p) => ({ p, age: ageDays(snapshot.as_of, p.listed_at) }));
  const raw: { label: string; min: number; max: number | null; protocols: number; pre: number; survival: number; mid: number }[] = [];
  for (const b of AGE_BUCKETS) {
    const inBucket = ages.filter(({ age }) => age !== null && age >= b.min && (b.max === null || age < b.max));
    const pre = inBucket.filter(({ p }) => isPreToken(p)).length;
    const survival = inBucket.length === 0 ? 0 : pre / inBucket.length;
    raw.push({ label: b.label, min: b.min, max: b.max, protocols: inBucket.length, pre, survival, mid: bucketMidYears(b) });
  }
  const pts = raw.filter((r) => r.survival > 0.02 && r.survival < 0.98 && r.mid > 0);
  const xs = pts.map((r) => Math.log(r.mid));
  const ys = pts.map((r) => Math.log(-Math.log(r.survival)));
  let k = 0.6;
  let tau = 2;
  if (xs.length >= 3) {
    const { beta } = ols(
      xs.map((x) => [1, x]),
      ys,
    );
    k = Math.min(1.5, Math.max(0.2, beta[1]!));
    tau = Math.exp(-beta[0]! / k);
    tau = Math.min(20, Math.max(0.2, tau));
  }
  const hazardAt = (ageYears: number): number => {
    const a = Math.max(0.05, ageYears);
    const h = (k / tau) * (a / tau) ** (k - 1);
    return Math.min(2, Math.max(0.02, h));
  };
  const buckets: AgeBucket[] = raw.map((r) => {
    const fitted = Math.exp(-((r.mid / tau) ** k));
    return {
      label: r.label,
      min_days: r.min,
      max_days: r.max,
      protocols: r.protocols,
      pre_token: r.pre,
      survival: Math.round(r.survival * 1e4) / 1e4,
      fitted_survival: Math.round(fitted * 1e4) / 1e4,
      hazard_per_year: Math.round(hazardAt(r.mid) * 1e4) / 1e4,
    };
  });
  return { buckets, weibull_k: Math.round(k * 1e4) / 1e4, weibull_tau_years: Math.round(tau * 1e4) / 1e4 };
}

/** The launch hazard at an age in days, from the fitted Weibull curve. */
export function hazardAtAge(ageDaysValue: number | null, survival: Survival): number {
  const years = ageDaysValue === null ? survival.weibull_tau_years : Math.max(0.05, ageDaysValue / 365);
  const { weibull_k: k, weibull_tau_years: tau } = survival;
  const h = (k / tau) * (years / tau) ** (k - 1);
  return Math.min(2, Math.max(0.02, h));
}

/** The growth momentum factor: fast growers get higher odds, shrinkers lower. */
export function growthMultiplier(change7d: number | null): number {
  const growth = Math.min(120, Math.max(-60, finite(change7d, 0)));
  return Math.round((1 + (growth / 100) * 0.5) * 1e4) / 1e4;
}

/** The chance a pre-token protocol launches within a year: its age's hazard from
 *  the fitted Weibull curve, turned into odds, times the growth momentum, clamped
 *  to a sane range. */
export function launchOdds(age: number | null, change7d: number | null, survival: Survival): { odds: number; hazard: number; growthMult: number } {
  // The hazard is rounded first: the dashboard only ever sees this rounded
  // value, so the odds and the implied value it recomputes must be built from
  // it, or the page and the board will disagree by a few thousand dollars.
  const hazard = Math.round(hazardAtAge(age, survival) * 1e4) / 1e4;
  const growthMult = growthMultiplier(change7d);
  const base = 1 - Math.exp(-hazard);
  const odds = Math.min(0.85, Math.max(0.05, base * growthMult));
  return { odds: Math.round(odds * 1e4) / 1e4, hazard, growthMult };
}

/** The fitted market value of a TVL, and its P25-P75 band from the fit's residuals. */
export function fittedValue(tvlUsd: number, fit: ValueFit): { value: number; lo: number; hi: number } {
  const logValue = fit.intercept + fit.slope * Math.log10(Math.max(1, tvlUsd));
  const value = Math.max(1, Math.round(10 ** logValue));
  const half = 0.6745 * fit.resid_sd_log10;
  const lo = Math.max(1, Math.round(10 ** (logValue - half)));
  const hi = Math.max(lo + 1, Math.round(10 ** (logValue + half)));
  return { value, lo, hi };
}

/** The three multipliers and the implied value one protocol gets under the fitted model. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  fit: ValueFit,
  survival: Survival,
): { fitted: number; lo: number; hi: number; odds: number; hazard: number; growthMult: number; implied: number; age: number | null } {
  const age = ageDays(asOf, protocol.listed_at);
  const { value, lo, hi } = fittedValue(protocol.tvl_usd, fit);
  const { odds, hazard, growthMult } = launchOdds(age, protocol.change_7d, survival);
  const implied = Math.max(1, Math.round(value * odds));
  return { fitted: value, lo, hi, odds, hazard, growthMult, implied, age };
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** One transaction's gas in dollars, from the chain the protocol runs on. */
export function gasPerTx(chain: string): number {
  const c = chain.toLowerCase();
  if (c.includes('ethereum')) return 8;
  if (c.includes('solana')) return 0.01;
  if (c.includes('base') || c.includes('arbitrum') || c.includes('optimism') || c.includes('zksync') || c.includes('linea') || c.includes('scroll') || c.includes('blast') || c.includes('mantle') || c.includes('polygon') || c.includes('mode') || c.includes('zora')) return 0.3;
  if (c.includes('bsc') || c.includes('bnb') || c.includes('opbnb')) return 0.2;
  if (c.includes('avalanche')) return 0.5;
  if (c.includes('tron')) return 0.5;
  return 1;
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The category's one action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`;
  if (c.includes('prediction')) return `Fund $${capital} and place one market position on ${name}.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/** The farm plan's own economics: total gas, active hours, and dollars per hour. */
export function farmEconomics(p: SnapshotProtocol, age: number | null): { capital: number; gasTotal: number; activeHours: number; usdPerHour: number; verdict: string } {
  const chain = chainOf(p);
  const gas = gasPerTx(chain);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const weeklyTx = Math.max(1, Math.round(hold / 7));
  const txCount = 1 + weeklyTx + 1; // set up, one a week, one claim check
  const gasTotal = Math.round(gas * txCount * 100) / 100;
  const activeMinutes = 15 + 10 * weeklyTx + 10 + 5;
  const activeHours = Math.round((activeMinutes / 60) * 100) / 100;
  const usdPerHour = Math.round((gasTotal / activeHours) * 100) / 100;
  const verdict = usdPerHour < 2 ? 'cheap' : usdPerHour <= 10 ? 'standard' : 'heavy';
  return { capital, gasTotal, activeHours, usdPerHour, verdict };
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/**
 * A protocol's farm plan: eight steps, each an action with a cost and a time.
 * The plan is derived from the protocol's own record (category, chains, TVL,
 * age), never from a hand-written list of names. The last step is the plan's
 * own verdict: what it costs in gas, how many active hours it takes, and the
 * dollars per hour that follows.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const gas = gasPerTx(chain);
  const econ = farmEconomics(p, age);
  const hold = holdDaysFor(age);
  const action = actionFor(p, econ.capital, chain);
  const weeklyTx = Math.max(1, Math.round(hold / 7));
  return [
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.`,
      cost: 'nothing but the wallet',
      time: '5 minutes',
    },
    {
      text: action,
      cost: `$${econ.capital} of capital and about $${gas} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: `Make one qualifying action each week for ${weeklyTx} weeks, such as a deposit, a borrow, a swap or a vote.`,
      cost: `about $${gas} of gas a week`,
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`,
      cost: `the $${econ.capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: `Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
    {
      text: `Check the position once a month: if the protocol's TVL has fallen by half or its points page has closed, unwind and move on.`,
      cost: 'about $1 of gas to unwind',
      time: '10 minutes a month',
    },
    {
      text: `Verdict: this plan costs about $${econ.gasTotal} in gas over ${econ.activeHours} active hours, which is $${econ.usdPerHour} per hour, a ${econ.verdict} plan on ${chain}.`,
      cost: `$${econ.gasTotal} of gas in total`,
      time: `${econ.activeHours} active hours over ${hold} days`,
    },
  ];
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, fit: ValueFit, survival: Survival): BoardRow[] {
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug, even one the snapshot no longer carries.
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: every other rankable pre-token protocol, whatever its TVL.
  // The watchlist is the floor, never the ceiling, so a chosen protocol stays chosen.
  const early = snapshot.protocols.filter((p) => !chosen.has(p.slug) && isRankable(p));
  for (const p of early) chosen.set(p.slug, p);

  const scored = [...chosen.values()].map((p) => {
    const v = impliedValue(p, snapshot.as_of, fit, survival);
    return { p, ...v };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    age_days: s.age,
    fitted_value_usd: s.fitted,
    launch_odds: s.odds,
    implied_value_usd: s.implied,
    band_lo_usd: s.lo,
    band_hi_usd: s.hi,
    model: {
      fit_intercept: fit.intercept,
      fit_slope: fit.slope,
      growth_pct: Math.min(120, Math.max(-60, finite(s.p.change_7d, 0))),
      growth_multiplier: s.growthMult,
      age_days: s.age,
      hazard_per_year: s.hazard,
    },
    farm_steps: farmSteps(s.p, s.age).map(stepText),
  }));
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p))
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** The pre-token protocols the board leaves out, each with its reason.
 *  A protocol on the board is never excluded: the watchlist is the floor. */
export function excludedRows(snapshot: Snapshot, boardSlugs: Set<string>): ExcludedRow[] {
  return snapshot.protocols
    .filter((p) => isPreToken(p) && !boardSlugs.has(p.slug))
    .map((p) => ({ slug: p.slug, name: p.name, reason: exclusionReason(p) ?? 'not rankable' }))
    .sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
}

/** A board row's compact form for data.js, with the farm plan generated in the page. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    fitted_value_usd: row.fitted_value_usd,
    launch_odds: row.launch_odds,
    implied_value_usd: row.implied_value_usd,
    band_lo_usd: row.band_lo_usd,
    band_hi_usd: row.band_hi_usd,
    growth_multiplier: row.model.growth_multiplier,
    hazard_per_year: row.model.hazard_per_year,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const fit = fitValueModel(snapshot);
  const survival = fitSurvival(snapshot);
  const board = buildBoard(snapshot, fit, survival);
  const live = liveRows(snapshot);
  const boardSlugs = new Set(board.map((r) => r.slug));
  const excluded = excludedRows(snapshot, boardSlugs);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    fit,
    survival,
    age_buckets: survival.buckets,
    model_version: MODEL_VERSION,
    watchlist: snapshot.watchlist,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    live_size: live.length,
    excluded_size: excluded.length,
    rows: board.map(radarRow),
    live,
    excluded,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
