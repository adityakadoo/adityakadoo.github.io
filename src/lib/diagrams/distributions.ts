import { compileExpr, unwrapLatex } from './expr';

export type DistKind = 'continuous' | 'discrete';

export interface NamedLaw {
  name: string;
  kind: DistKind;
  params: Record<string, number>;
  pdf: (x: number) => number;
  xmin: number;
  xmax: number;
  support?: number[];
}

function factorial(n: number): number {
  let v = 1;
  for (let i = 2; i <= n; i++) v *= i;
  return v;
}

function binomial(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  if (k === 0 || k === n) return 1;
  let v = 1;
  for (let i = 1; i <= k; i++) v = (v * (n - k + i)) / i;
  return v;
}

function numArgs(raw: string): number[] {
  return raw
    .split(',')
    .map((p) => Number(p.trim().replace(/\^2$/, '')))
    .filter((n) => Number.isFinite(n));
}

function unwrapLaw(source: string): string {
  return unwrapLatex(source)
    .replace(/\\sim|∼|~|sim/g, '~')
    .replace(/\s+/g, '');
}

export function parseNamedLaw(source: string): NamedLaw | null {
  const s = unwrapLaw(source);
  const match = s.match(/(?:[A-Za-z]~)?\\?([A-Za-z]+)\(([^)]*)\)/) ?? s.match(/\\?([A-Za-z]+)\(([^)]*)\)/);
  if (!match) return null;
  const name = match[1].toLowerCase();
  const args = numArgs(match[2]);

  if (name === 'n' || name === 'norm' || name === 'normal' || name === 'mathcaln' || name === 'mathrmn') {
    const mu = args[0] ?? 0;
    const second = args[1] ?? 1;
    const sigma = second < 0 ? 1 : Math.sqrt(second);
    const safe = sigma > 0 ? sigma : 1;
    return {
      name: 'normal',
      kind: 'continuous',
      params: { mu, sigma: safe },
      xmin: mu - 4 * safe,
      xmax: mu + 4 * safe,
      pdf: (x) => (1 / (safe * Math.sqrt(2 * Math.PI))) * Math.exp(-0.5 * ((x - mu) / safe) ** 2),
    };
  }
  if (name === 'u' || name === 'unif' || name === 'uniform') {
    const a = args[0] ?? 0;
    const b = args[1] ?? 1;
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const span = hi - lo || 1;
    return {
      name: 'uniform',
      kind: 'continuous',
      params: { a: lo, b: hi },
      xmin: lo - 0.15 * span,
      xmax: hi + 0.15 * span,
      pdf: (x) => (x >= lo && x <= hi ? 1 / span : 0),
    };
  }
  if (name === 'exp' || name === 'exponential') {
    const lambda = args[0] ?? 1;
    const l = lambda > 0 ? lambda : 1;
    return {
      name: 'exponential',
      kind: 'continuous',
      params: { lambda: l },
      xmin: 0,
      xmax: 6 / l,
      pdf: (x) => (x >= 0 ? l * Math.exp(-l * x) : 0),
    };
  }
  if (name === 'bin' || name === 'binom' || name === 'binomial') {
    const n = Math.max(0, Math.round(args[0] ?? 10));
    const p = Math.min(1, Math.max(0, args[1] ?? 0.5));
    return {
      name: 'binomial',
      kind: 'discrete',
      params: { n, p },
      xmin: -0.6,
      xmax: n + 0.6,
      support: Array.from({ length: n + 1 }, (_, k) => k),
      pdf: (k) => binomial(n, Math.round(k)) * p ** Math.round(k) * (1 - p) ** (n - Math.round(k)),
    };
  }
  if (name === 'bern' || name === 'bernoulli') {
    const p = Math.min(1, Math.max(0, args[0] ?? 0.5));
    return {
      name: 'bernoulli',
      kind: 'discrete',
      params: { p },
      xmin: -0.6,
      xmax: 1.6,
      support: [0, 1],
      pdf: (k) => {
        const x = Math.round(k);
        if (x === 1) return p;
        if (x === 0) return 1 - p;
        return 0;
      },
    };
  }
  if (name === 'pois' || name === 'poisson') {
    const lambda = args[0] ?? 3;
    const l = lambda > 0 ? lambda : 1;
    const kMax = Math.max(8, Math.ceil(l + 6 * Math.sqrt(l)));
    return {
      name: 'poisson',
      kind: 'discrete',
      params: { lambda: l },
      xmin: -0.6,
      xmax: kMax + 0.6,
      support: Array.from({ length: kMax + 1 }, (_, k) => k),
      pdf: (k) => {
        const x = Math.round(k);
        if (x < 0) return 0;
        return (Math.exp(-l) * l ** x) / factorial(x);
      },
    };
  }
  if (name === 'geo' || name === 'geom' || name === 'geometric') {
    const p = Math.min(1, Math.max(1e-6, args[0] ?? 0.5));
    const kMax = Math.min(24, Math.ceil(Math.log(0.01) / Math.log(1 - p)));
    return {
      name: 'geometric',
      kind: 'discrete',
      params: { p },
      xmin: 0.4,
      xmax: kMax + 0.6,
      support: Array.from({ length: kMax }, (_, i) => i + 1),
      pdf: (k) => {
        const x = Math.round(k);
        return x >= 1 ? (1 - p) ** (x - 1) * p : 0;
      },
    };
  }
  return null;
}

export function lawFromNamedParams(spec: Record<string, unknown>): NamedLaw | null {
  const dist = String(spec.dist ?? spec.law ?? spec.distribution ?? '').toLowerCase();
  if (!dist) return null;
  const n = (key: string, fallback: number) => {
    const v = Number(spec[key]);
    return Number.isFinite(v) ? v : fallback;
  };
  if (dist === 'normal' || dist === 'n' || dist === 'gaussian') {
    return parseNamedLaw(`N(${n('mu', 0)},${n('sigma', 1) ** 2})`);
  }
  if (dist === 'uniform' || dist === 'u') return parseNamedLaw(`U(${n('a', 0)},${n('b', 1)})`);
  if (dist === 'exponential' || dist === 'exp') return parseNamedLaw(`Exp(${n('lambda', 1)})`);
  if (dist === 'binomial' || dist === 'bin') return parseNamedLaw(`Bin(${n('n', 10)},${n('p', 0.5)})`);
  if (dist === 'bernoulli' || dist === 'bern') return parseNamedLaw(`Bern(${n('p', 0.5)})`);
  if (dist === 'poisson' || dist === 'pois') return parseNamedLaw(`Poisson(${n('lambda', 3)})`);
  if (dist === 'geometric' || dist === 'geo') return parseNamedLaw(`Geo(${n('p', 0.5)})`);
  return null;
}

export function compileDensity(source: string): (x: number) => number {
  return compileExpr(source);
}
