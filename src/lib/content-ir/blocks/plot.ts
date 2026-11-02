import { createPlotFrame } from '../../diagrams/axes';
import { compileExpr, ExprError } from '../../diagrams/expr';
import { errorSvg, seriesColor } from '../../diagrams/theme';
import { asNumberList, asRecord, asString, asStringList, parseBlockBody } from '../parse-body';
import type { BlockAdapter, Visual } from '../types';

const SAMPLE_N = 200;

function looksLikeEquation(text: string): boolean {
  const s = text.trim();
  if (!s) return false;
  if (/^\$\$/.test(s) || /\\frac|\\sin|\\cos|\\exp/.test(s)) return true;
  if (/^[yf](?:\s*\(\s*x\s*\))?\s*=/i.test(s)) return true;
  return /[xX]/.test(s) && /[+\-*/^]|\\/.test(s);
}

function collectEquations(spec: Record<string, unknown>, body: string): string[] {
  const out: string[] = [];
  const push = (value: unknown) => {
    for (const item of asStringList(value)) {
      const s = item.trim();
      if (!s) continue;
      if (asNumberList(s).length > 1 && !/[xX]/.test(s)) continue;
      if (looksLikeEquation(s) || /^[^=]+=/.test(s) || /[xX+\-*/^\\]/.test(s)) {
        out.push(s);
      }
    }
  };
  push(spec.y);
  push(spec.y2);
  push(spec.f);
  push(spec['f(x)']);
  push(spec.eq);
  push(spec.fn);
  const loose = asStringList(spec.loose);
  for (const line of loose) {
    if (looksLikeEquation(line) || /^\$\$/.test(line)) out.push(line.replaceAll('$$', '').trim());
  }
  for (const block of body.matchAll(/\$\$([\s\S]+?)\$\$/g)) {
    const inner = block[1].trim();
    if (inner) out.push(inner);
  }
  return unique(out.filter(Boolean));
}

function unique(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    if (seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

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

function isFunctionPlot(spec: Record<string, unknown>, equations: string[]): boolean {
  const type = String(spec.type ?? '').toLowerCase();
  if (type === 'function' || type === 'graph' || type === 'fn') return true;
  if (type === 'bar' || type === 'line') return false;
  return equations.length > 0;
}

function sampleSeries(expr: string, xmin: number, xmax: number, samples: number): { x: number; y: number }[] {
  const fn = compileExpr(expr);
  const n = Math.max(8, samples);
  const pts: { x: number; y: number }[] = [];
  for (let i = 0; i <= n; i++) {
    const x = xmin + ((xmax - xmin) * i) / n;
    const y = fn(x);
    if (Number.isFinite(y)) pts.push({ x, y });
  }
  return pts;
}

function pathFrom(pts: { x: number; y: number }[], mapX: (x: number) => number, mapY: (y: number) => number): string {
  if (!pts.length) return '';
  return pts
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${mapX(p.x).toFixed(2)} ${mapY(p.y).toFixed(2)}`)
    .join(' ');
}

function renderFunctionPlot(spec: Record<string, unknown>, equations: string[]): string {
  try {
    const xmin = num(spec, 'xmin') ?? -5;
    const xmax = num(spec, 'xmax') ?? 5;
    const samples = num(spec, 'samples') ?? SAMPLE_N;
    const series = equations.map((src) => ({ src, pts: sampleSeries(src, xmin, xmax, samples) }));
    const ys = series.flatMap((s) => s.pts.map((p) => p.y));
    const pad = 0.08;
    let ymin = num(spec, 'ymin');
    let ymax = num(spec, 'ymax');
    if (ymin == null || ymax == null) {
      const lo = ys.length ? Math.min(...ys) : -1;
      const hi = ys.length ? Math.max(...ys) : 1;
      const span = hi - lo || 1;
      if (ymin == null) ymin = lo - span * pad;
      if (ymax == null) ymax = hi + span * pad;
    }
    const frame = createPlotFrame({
      xmin,
      xmax,
      ymin,
      ymax,
      xstep: num(spec, 'xstep'),
      ystep: num(spec, 'ystep'),
      xlabel: asString(spec.xlabel, 'x'),
      ylabel: asString(spec.ylabel, spec.yLabel ? String(spec.yLabel) : 'y'),
      xunit: asString(spec.xunit),
      yunit: asString(spec.yunit),
      grid: flag(spec, 'grid', true),
      className: 'plot-svg graph-svg',
    });
    const paths = series
      .map((s, i) => {
        const d = pathFrom(s.pts, frame.mapX, frame.mapY);
        if (!d) return '';
        return `<path d="${d}" fill="none" stroke="${seriesColor(i)}" stroke-width="2"/>`;
      })
      .join('');
    return `${frame.open}${frame.axes}${paths}${frame.close}`;
  } catch (err) {
    const msg = err instanceof ExprError ? err.message : 'Could not plot expression.';
    return errorSvg(msg);
  }
}

function renderDiscretePlot(spec: Record<string, unknown>): string {
  const type = String(spec.type ?? 'bar');
  const y = asNumberList(spec.y ?? spec.values);
  const xLabels = Array.isArray(spec.x) || Array.isArray(spec.labels)
    ? asStringList(spec.x ?? spec.labels)
    : asStringList(spec.x ?? spec.labels);
  const n = Math.min(xLabels.length || y.length, y.length);
  const labels = xLabels.length ? xLabels.slice(0, n) : Array.from({ length: n }, (_, i) => String(i + 1));
  const ymin = num(spec, 'ymin') ?? 0;
  const ymax = num(spec, 'ymax') ?? Math.max(...y.slice(0, n), 1) * 1.12;
  const frame = createPlotFrame({
    xmin: 0,
    xmax: Math.max(n, 1),
    ymin,
    ymax,
    xstep: 1,
    ystep: num(spec, 'ystep'),
    xlabel: asString(spec.xlabel),
    ylabel: asString(spec.ylabel, spec.yLabel ? String(spec.yLabel) : ''),
    xunit: asString(spec.xunit),
    yunit: asString(spec.yunit),
    grid: flag(spec, 'grid', true),
    xTickLabels: labels,
    className: 'plot-svg',
  });

  if (type === 'line' && n > 0) {
    const pts = y.slice(0, n).map((val, i) => ({
      x: i + 0.5,
      y: val,
    }));
    const d = pathFrom(pts, frame.mapX, frame.mapY);
    const dots = pts
      .map((p) => `<circle cx="${frame.mapX(p.x).toFixed(1)}" cy="${frame.mapY(p.y).toFixed(1)}" r="3.5" fill="${seriesColor(0)}"/>`)
      .join('');
    return `${frame.open}${frame.axes}<path d="${d}" fill="none" stroke="${seriesColor(0)}" stroke-width="2.2"/>${dots}${frame.close}`;
  }

  const gap = 0.18;
  const bars = y.slice(0, n).map((val, i) => {
    const x0 = frame.mapX(i + gap);
    const x1 = frame.mapX(i + 1 - gap);
    const y0 = frame.mapY(Math.max(val, ymin));
    const y1 = frame.mapY(ymin);
    const h = Math.max(0, y1 - y0);
    return `<rect x="${x0.toFixed(2)}" y="${y0.toFixed(2)}" width="${(x1 - x0).toFixed(2)}" height="${h.toFixed(2)}" fill="${seriesColor(0)}"/>`;
  });
  return `${frame.open}${frame.axes}${bars.join('')}${frame.close}`;
}

export function renderPlotSvg(spec: Record<string, unknown>): string {
  const body = asString(spec._body);
  const equations = collectEquations(spec, body);
  if (isFunctionPlot(spec, equations)) {
    if (!equations.length) return errorSvg('No equation to plot. Use y=x^2 or f(x)=...');
    return renderFunctionPlot(spec, equations);
  }
  return renderDiscretePlot(spec);
}

export const plotAdapter: BlockAdapter = {
  name: 'plot',
  category: 2,
  langs: ['plot', 'graph'],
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
    return `<div class="svg-box plot-box">${renderPlotSvg(block.props)}</div>`;
  },
  caption(block) {
    if (block.caption) return block.caption;
    const type = String(block.props.type ?? 'bar');
    return `A ${type} chart.`;
  },
  visual(block): Visual {
    return { kind: 'svg', content: renderPlotSvg(block.props), width: 720, height: 400 };
  },
  frames: () => null,
  fallback: (block) => plotAdapter.caption(block),
};
