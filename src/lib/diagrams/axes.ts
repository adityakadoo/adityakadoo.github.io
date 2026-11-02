import { escapeSvg, theme } from './theme';

export interface AxisSpec {
  width?: number;
  height?: number;
  xmin: number;
  xmax: number;
  ymin: number;
  ymax: number;
  xstep?: number;
  ystep?: number;
  xlabel?: string;
  ylabel?: string;
  xunit?: string;
  yunit?: string;
  grid?: boolean;
  xTickLabels?: string[];
  className?: string;
}

export interface PlotFrame {
  width: number;
  height: number;
  left: number;
  top: number;
  plotW: number;
  plotH: number;
  xmin: number;
  xmax: number;
  ymin: number;
  ymax: number;
  mapX: (x: number) => number;
  mapY: (y: number) => number;
  open: string;
  close: string;
  axes: string;
}

export function niceStep(min: number, max: number, target = 6): number {
  const span = Math.abs(max - min) || 1;
  const raw = span / target;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const residual = raw / mag;
  const nice = residual >= 5 ? 10 : residual >= 2 ? 5 : residual >= 1 ? 2 : 1;
  return nice * mag;
}

export function ticks(min: number, max: number, step?: number): number[] {
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  const s = step && step > 0 ? step : niceStep(lo, hi);
  const start = Math.ceil((lo - 1e-12) / s) * s;
  const out: number[] = [];
  for (let v = start; v <= hi + 1e-12; v += s) {
    out.push(Number(v.toPrecision(12)));
    if (out.length > 48) break;
  }
  return out;
}

export function formatTick(value: number): string {
  const v = Object.is(value, -0) ? 0 : value;
  const a = Math.abs(v);
  if (a !== 0 && (a >= 1e4 || a < 0.001)) return v.toExponential(1);
  if (Number.isInteger(v)) return String(v);
  return String(Number(v.toPrecision(6)));
}

function axisTitle(label?: string, unit?: string): string {
  const name = (label ?? '').trim();
  const u = (unit ?? '').trim();
  if (name && u) return `${name} (${u})`;
  return name || u;
}

export function createPlotFrame(spec: AxisSpec): PlotFrame {
  const width = spec.width ?? 720;
  const height = spec.height ?? 400;
  const yTitle = axisTitle(spec.ylabel, spec.yunit);
  const xTitle = axisTitle(spec.xlabel, spec.xunit);
  const left = yTitle ? 68 : 52;
  const right = 22;
  const top = 22;
  const bottom = xTitle ? 56 : 42;
  const plotW = width - left - right;
  const plotH = height - top - bottom;
  const xmin = spec.xmin;
  const xmax = spec.xmax === spec.xmin ? spec.xmin + 1 : spec.xmax;
  const ymin = spec.ymin;
  const ymax = spec.ymax === spec.ymin ? spec.ymin + 1 : spec.ymax;
  const xSpan = xmax - xmin;
  const ySpan = ymax - ymin;

  const mapX = (x: number) => left + ((x - xmin) / xSpan) * plotW;
  const mapY = (y: number) => top + plotH - ((y - ymin) / ySpan) * plotH;

  const xTicks = spec.xTickLabels?.length
    ? spec.xTickLabels.map((label, i) => ({
        v: xmin + ((i + 0.5) * xSpan) / spec.xTickLabels!.length,
        label,
      }))
    : ticks(xmin, xmax, spec.xstep).map((v) => ({ v, label: formatTick(v) }));
  const yTicks = ticks(ymin, ymax, spec.ystep).map((v) => ({ v, label: formatTick(v) }));

  const gridOn = spec.grid !== false;
  const grid = gridOn
    ? [
        ...xTicks.map(({ v }) => {
          const x = mapX(v);
          return `<line x1="${x.toFixed(2)}" y1="${top}" x2="${x.toFixed(2)}" y2="${top + plotH}" stroke="${theme.grid}" stroke-width="${theme.gridStroke}"/>`;
        }),
        ...yTicks.map(({ v }) => {
          const y = mapY(v);
          return `<line x1="${left}" y1="${y.toFixed(2)}" x2="${left + plotW}" y2="${y.toFixed(2)}" stroke="${theme.grid}" stroke-width="${theme.gridStroke}"/>`;
        }),
      ].join('')
    : '';

  const xTickMarks = xTicks
    .map(({ v, label }) => {
      const x = mapX(v);
      return `<line x1="${x.toFixed(2)}" y1="${top + plotH}" x2="${x.toFixed(2)}" y2="${top + plotH + 5}" stroke="${theme.axis}" stroke-width="${theme.stroke}"/>
      <text x="${x.toFixed(2)}" y="${top + plotH + 18}" text-anchor="middle" fill="${theme.axis}" font-size="${theme.tickSize}" font-family="${theme.font}">${escapeSvg(label)}</text>`;
    })
    .join('');

  const yTickMarks = yTicks
    .map(({ v, label }) => {
      const y = mapY(v);
      return `<line x1="${left - 5}" y1="${y.toFixed(2)}" x2="${left}" y2="${y.toFixed(2)}" stroke="${theme.axis}" stroke-width="${theme.stroke}"/>
      <text x="${left - 8}" y="${(y + 4).toFixed(2)}" text-anchor="end" fill="${theme.axis}" font-size="${theme.tickSize}" font-family="${theme.font}">${escapeSvg(label)}</text>`;
    })
    .join('');

  const xLabel = xTitle
    ? `<text x="${left + plotW / 2}" y="${height - 10}" text-anchor="middle" fill="${theme.ink}" font-size="${theme.labelSize}" font-family="${theme.font}">${escapeSvg(xTitle)}</text>`
    : '';
  const yLabel = yTitle
    ? `<text x="16" y="${top + plotH / 2}" text-anchor="middle" fill="${theme.ink}" font-size="${theme.labelSize}" font-family="${theme.font}" transform="rotate(-90 16 ${top + plotH / 2})">${escapeSvg(yTitle)}</text>`
    : '';

  const axes = `
    <rect x="0" y="0" width="${width}" height="${height}" fill="${theme.paper}"/>
    ${grid}
    <rect x="${left}" y="${top}" width="${plotW}" height="${plotH}" fill="none" stroke="${theme.axis}" stroke-width="${theme.stroke}"/>
    ${xTickMarks}
    ${yTickMarks}
    ${xLabel}
    ${yLabel}
  `;

  const className = spec.className ?? 'plot-svg';
  return {
    width,
    height,
    left,
    top,
    plotW,
    plotH,
    xmin,
    xmax,
    ymin,
    ymax,
    mapX,
    mapY,
    open: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" class="${className}">`,
    close: `</svg>`,
    axes,
  };
}
