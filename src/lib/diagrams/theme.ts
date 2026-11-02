/** Ink tokens for static SVG figures. Themes override these on `:root`. */
export const theme = {
  ink: 'var(--diagram-ink)',
  axis: 'var(--diagram-axis)',
  grid: 'var(--diagram-grid)',
  paper: 'var(--diagram-paper)',
  paperWarm: 'var(--diagram-paper)',
  accent: 'var(--diagram-1)',
  secondary: 'var(--diagram-2)',
  tertiary: 'var(--diagram-3)',
  quaternary: 'var(--diagram-4)',
  muted: 'var(--diagram-muted)',
  region: 'var(--diagram-region)',
  font: 'var(--font-body)',
  fontMono: 'var(--font-mono)',
  labelSize: 13,
  tickSize: 12,
  stroke: 1.5,
  gridStroke: 1,
  series: [
    'var(--diagram-1)',
    'var(--diagram-2)',
    'var(--diagram-3)',
    'var(--diagram-4)',
    'var(--diagram-5)',
  ],
} as const;

export function seriesColor(index: number): string {
  return theme.series[index % theme.series.length];
}

/** Named inks for figure specs. Unknown values (hex, `var(--…)`) pass through. */
export function resolveInk(value: string | undefined, fallback: string): string {
  if (!value) return fallback;
  switch (value.trim().toLowerCase()) {
    case 'accent':
    case 'red':
      return theme.accent;
    case 'secondary':
    case 'navy':
      return theme.secondary;
    case 'tertiary':
      return theme.tertiary;
    case 'quaternary':
      return theme.quaternary;
    case 'muted':
      return theme.muted;
    case 'ink':
      return theme.ink;
    case 'axis':
      return theme.axis;
    case 'paper':
      return theme.paper;
    case 'cream':
    case 'region':
      return theme.region;
    default:
      return value;
  }
}

/** Fallback custom properties so video rasterizers (no page CSS) still paint. */
export const VIDEO_DIAGRAM_STYLE =
  '--diagram-ink:#111111;--diagram-axis:#111111;--diagram-grid:#cccccc;--diagram-paper:#ffffff;--diagram-muted:#666666;--diagram-region:#e8e4d9;--diagram-1:#111111;--diagram-2:#444444;--diagram-3:#666666;--diagram-4:#888888;--diagram-5:#aaaaaa;--font-body:"Times New Roman",Times,serif;--font-mono:"Courier New",Courier,monospace';

export function escapeSvg(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function errorSvg(message: string, width = 720, height = 160): string {
  const lines = message.split('\n').slice(0, 4);
  const texts = lines
    .map(
      (line, i) =>
        `<text x="${width / 2}" y="${height / 2 - ((lines.length - 1) * 18) / 2 + i * 18}" text-anchor="middle" fill="${theme.accent}" font-size="14" font-family="${theme.font}">${escapeSvg(line)}</text>`,
    )
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" class="diagram-error" role="img">
  <rect width="${width}" height="${height}" fill="${theme.paperWarm}"/>
  ${texts}
</svg>`;
}
