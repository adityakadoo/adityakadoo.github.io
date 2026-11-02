import { createPlotFrame } from '../../diagrams/axes';
import { compileDensity, lawFromNamedParams, parseNamedLaw } from '../../diagrams/distributions';
import { ExprError } from '../../diagrams/expr';
import { errorSvg, theme } from '../../diagrams/theme';
import { asNumberList, asRecord, asString, asStringList, parseBlockBody } from '../parse-body';
import type { BlockAdapter, Visual } from '../types';

function num(spec: Record<string, unknown>, key: string): number | undefined {
  const raw = spec[key];
  if (raw == null || raw === '') return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

function flag(spec: Record<string, unknown>, key: string, fallback = true): boolean {
  const raw = spec[key];
  if (raw == null) return fallback;
  const s = String(raw).toLowerCase();
  if (s === 'false' || s === '0' || s === 'off' || s === 'no') return false;
  return true;
}

function shadeRange(spec: Record<string, unknown>): [number, number] | null {
  const raw = spec.shade ?? spec.interval;
  const nums = asNumberList(raw);
  if (nums.length >= 2) return [Math.min(nums[0], nums[1]), Math.max(nums[0], nums[1])];
  return null;
}

function firstLawSource(spec: Record<string, unknown>): string {
  for (const line of asStringList(spec.loose)) {
    if (/\\sim|∼|~/.test(line) || parseNamedLaw(line)) return line;
  }
  const body = asString(spec._body);
  const first = body
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith('#') && !/^(xmin|xmax|ymin|ymax|xstep|ystep|xlabel|ylabel|xunit|yunit|grid|caption|shade|bins|samples|type|dist|law|f|x|p|values)\s*[=:]/i.test(l));
  return first ?? '';
}

function formulaSource(spec: Record<string, unknown>): string {
  const fromProps =
    asStringList(spec.f).find(Boolean) ??
    asStringList(spec['f(x)']).find(Boolean) ??
    asStringList(spec.eq).find(Boolean) ??
    '';
  if (fromProps) return fromProps;
  for (const line of asStringList(spec.loose)) {
    if (/^f\s*(\(\s*x\s*\))?\s*=/i.test(line) || /\\frac/.test(line)) return line;
  }
  const body = asString(spec._body);
  const math = body.match(/\$\$([\s\S]+?)\$\$/);
  return math?.[1].trim() ?? '';
}

function histogram(samples: number[], bins: number, xmin: number, xmax: number): { x: number; y: number; w: number }[] {
  const n = Math.max(2, Math.round(bins));
  const span = xmax - xmin || 1;
  const w = span / n;
  const counts = Array.from({ length: n }, () => 0);
  for (const s of samples) {
    if (s < xmin || s > xmax) continue;
    const i = Math.min(n - 1, Math.floor(((s - xmin) / span) * n));
    counts[i] += 1;
  }
  const total = samples.length || 1;
  return counts.map((c, i) => ({
    x: xmin + i * w,
    y: c / (total * w),
    w,
  }));
}

function renderContinuous(
  spec: Record<string, unknown>,
  pdf: (x: number) => number,
  domain: { xmin: number; xmax: number },
): string {
  const xmin = num(spec, 'xmin') ?? domain.xmin;
  const xmax = num(spec, 'xmax') ?? domain.xmax;
  const samples = num(spec, 'samples') ?? 220;
  const pts: { x: number; y: number }[] = [];
  for (let i = 0; i <= samples; i++) {
    const x = xmin + ((xmax - xmin) * i) / samples;
    const y = pdf(x);
    if (Number.isFinite(y)) pts.push({ x, y });
  }
  const ys = pts.map((p) => p.y);
  const ymin = num(spec, 'ymin') ?? 0;
  const ymax = num(spec, 'ymax') ?? Math.max(...ys, 0.1) * 1.12;
  const frame = createPlotFrame({
    xmin,
    xmax,
    ymin,
    ymax,
    xstep: num(spec, 'xstep'),
    ystep: num(spec, 'ystep'),
    xlabel: asString(spec.xlabel, 'x'),
    ylabel: asString(spec.ylabel, spec.yLabel ? String(spec.yLabel) : 'density'),
    xunit: asString(spec.xunit),
    yunit: asString(spec.yunit),
    grid: flag(spec, 'grid', true),
    className: 'plot-svg stat-svg',
  });
  const d = pts
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${frame.mapX(p.x).toFixed(2)} ${frame.mapY(p.y).toFixed(2)}`)
    .join(' ');
  const shade = shadeRange(spec);
  let shadePath = '';
  if (shade) {
    const [a, b] = shade;
    const band = pts.filter((p) => p.x >= a && p.x <= b);
    if (band.length) {
      const start = `${frame.mapX(band[0].x).toFixed(2)} ${frame.mapY(ymin).toFixed(2)}`;
      const mid = band.map((p) => `${frame.mapX(p.x).toFixed(2)} ${frame.mapY(p.y).toFixed(2)}`).join(' ');
      const end = `${frame.mapX(band[band.length - 1].x).toFixed(2)} ${frame.mapY(ymin).toFixed(2)}`;
      shadePath = `<path d="M ${start} L ${mid} L ${end} Z" fill="${theme.accent}" fill-opacity="0.22" stroke="none"/>`;
    }
  }
  return `${frame.open}${frame.axes}${shadePath}<path d="${d}" fill="none" stroke="${theme.accent}" stroke-width="2"/>${frame.close}`;
}

function renderDiscrete(
  spec: Record<string, unknown>,
  xs: number[],
  ps: number[],
): string {
  const n = Math.min(xs.length, ps.length);
  const xmin = num(spec, 'xmin') ?? (n ? Math.min(...xs.slice(0, n)) - 0.6 : 0);
  const xmax = num(spec, 'xmax') ?? (n ? Math.max(...xs.slice(0, n)) + 0.6 : 1);
  const ymin = num(spec, 'ymin') ?? 0;
  const ymax = num(spec, 'ymax') ?? Math.max(...ps.slice(0, n), 0.1) * 1.15;
  const frame = createPlotFrame({
    xmin,
    xmax,
    ymin,
    ymax,
    xstep: num(spec, 'xstep') ?? 1,
    ystep: num(spec, 'ystep'),
    xlabel: asString(spec.xlabel, 'x'),
    ylabel: asString(spec.ylabel, spec.yLabel ? String(spec.yLabel) : 'p(x)'),
    xunit: asString(spec.xunit),
    yunit: asString(spec.yunit),
    grid: flag(spec, 'grid', true),
    className: 'plot-svg stat-svg',
  });
  const half = 0.42;
  const bars = xs.slice(0, n).map((x, i) => {
    const x0 = frame.mapX(x - half);
    const x1 = frame.mapX(x + half);
    const y0 = frame.mapY(ps[i]);
    const y1 = frame.mapY(ymin);
    const h = Math.max(0, y1 - y0);
    return `<rect x="${x0.toFixed(2)}" y="${y0.toFixed(2)}" width="${(x1 - x0).toFixed(2)}" height="${h.toFixed(2)}" fill="${theme.accent}"/>`;
  });
  return `${frame.open}${frame.axes}${bars.join('')}${frame.close}`;
}

export function renderStatSvg(spec: Record<string, unknown>): string {
  try {
    const law = parseNamedLaw(firstLawSource(spec)) ?? lawFromNamedParams(spec);
    const samples = asNumberList(spec.samples ?? spec.data);
    const xs = asNumberList(spec.x ?? spec.values);
    const ps = asNumberList(spec.p ?? spec.prob ?? spec.y);
    const formula = formulaSource(spec);

    if (law?.kind === 'continuous') {
      return renderContinuous(spec, law.pdf, law);
    }
    if (law?.kind === 'discrete' && law.support) {
      return renderDiscrete(
        spec,
        law.support,
        law.support.map((x) => law.pdf(x)),
      );
    }
    if (formula) {
      const pdf = compileDensity(formula);
      const xmin = num(spec, 'xmin') ?? -4;
      const xmax = num(spec, 'xmax') ?? 4;
      return renderContinuous(spec, pdf, { xmin, xmax });
    }
    if (xs.length && ps.length) {
      return renderDiscrete(spec, xs, ps);
    }
    if (samples.length) {
      const lo = num(spec, 'xmin') ?? Math.min(...samples);
      const hi = num(spec, 'xmax') ?? Math.max(...samples);
      const bins = num(spec, 'bins') ?? 10;
      const bars = histogram(samples, bins, lo, hi);
      const ymax = num(spec, 'ymax') ?? Math.max(...bars.map((b) => b.y), 0.1) * 1.12;
      const frame = createPlotFrame({
        xmin: lo,
        xmax: hi,
        ymin: num(spec, 'ymin') ?? 0,
        ymax,
        xstep: num(spec, 'xstep'),
        ystep: num(spec, 'ystep'),
        xlabel: asString(spec.xlabel, 'x'),
        ylabel: asString(spec.ylabel, 'density'),
        xunit: asString(spec.xunit),
        yunit: asString(spec.yunit),
        grid: flag(spec, 'grid', true),
        className: 'plot-svg stat-svg',
      });
      const rects = bars.map((b) => {
        const x0 = frame.mapX(b.x);
        const x1 = frame.mapX(b.x + b.w);
        const y1 = frame.mapY(0);
        const y0 = frame.mapY(b.y);
        return `<rect x="${x0.toFixed(2)}" y="${y0.toFixed(2)}" width="${(x1 - x0).toFixed(2)}" height="${(y1 - y0).toFixed(2)}" fill="${theme.accent}" fill-opacity="0.85"/>`;
      });
      return `${frame.open}${frame.axes}${rects.join('')}${frame.close}`;
    }
    return errorSvg('No distribution to plot. Use X \\sim N(0,1), f(x)=..., or x=/p= pairs.');
  } catch (err) {
    const msg = err instanceof ExprError ? err.message : 'Could not plot distribution.';
    return errorSvg(msg);
  }
}

export const statAdapter: BlockAdapter = {
  name: 'stat',
  category: 2,
  langs: ['stat', 'dist'],
  parse(input) {
    const { props, json, loose } = parseBlockBody(input.value);
    const spec: Record<string, unknown> = {
      ...asRecord(json),
      ...input.attributes,
      ...props,
      loose,
      _body: input.value,
    };
    return {
      props: spec,
      caption: asString(spec.caption ?? input.attributes.caption),
    };
  },
  html(block) {
    return `<div class="svg-box stat-box">${renderStatSvg(block.props)}</div>`;
  },
  caption(block) {
    if (block.caption) return block.caption;
    return 'A distribution plot.';
  },
  visual(block): Visual {
    return { kind: 'svg', content: renderStatSvg(block.props), width: 720, height: 400 };
  },
  frames: () => null,
  fallback: (block) => statAdapter.caption(block),
};
