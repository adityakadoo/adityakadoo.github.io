import { escapeSvg, theme } from './theme';

function parseFormation(raw: string | undefined, fallback: number[]): number[] {
  if (!raw?.trim()) return fallback;
  const parts = raw.split('-').map((p) => Number.parseInt(p, 10));
  if (parts.length === 0 || parts.some((n) => !Number.isFinite(n) || n < 1 || n > 11)) {
    return fallback;
  }
  return parts;
}

function linePositions(
  counts: number[],
  xStart: number,
  xEnd: number,
  yTop: number,
  yBot: number,
): { x: number; y: number }[] {
  const points: { x: number; y: number }[] = [];
  const lines = counts.length;
  for (let i = 0; i < lines; i++) {
    const t = lines === 1 ? 0.5 : i / (lines - 1);
    const x = xStart + (xEnd - xStart) * t;
    const n = counts[i];
    for (let j = 0; j < n; j++) {
      const u = n === 1 ? 0.5 : (j + 1) / (n + 1);
      const y = yTop + (yBot - yTop) * u;
      points.push({ x, y });
    }
  }
  return points;
}

export function renderFootballFieldFromProps(props: Record<string, string>): string {
  const home = parseFormation(props.home, [4, 3, 3]);
  const away = parseFormation(props.away, [4, 4, 2]);
  const realistic = (props.style ?? '').toLowerCase() === 'pitch';
  const W = 800;
  const H = 520;
  const pad = 36;
  const pitchX = pad;
  const pitchY = pad;
  const pitchW = W - pad * 2;
  const pitchH = H - pad * 2;

  const homePts = linePositions([1, ...home], pitchX + 28, pitchX + pitchW * 0.42, pitchY, pitchY + pitchH);
  const awayPts = linePositions([1, ...away], pitchX + pitchW - 28, pitchX + pitchW * 0.58, pitchY, pitchY + pitchH);

  const players = [
    ...homePts.map((p, i) => ({ ...p, fill: theme.accent, r: i === 0 ? 13 : 10 })),
    ...awayPts.map((p, i) => ({ ...p, fill: theme.secondary, r: i === 0 ? 13 : 10 })),
  ];

  const cx = pitchX + pitchW / 2;
  const cy = pitchY + pitchH / 2;
  const boxW = pitchW * 0.16;
  const boxH = pitchH * 0.44;
  const sixW = pitchW * 0.06;
  const sixH = pitchH * 0.2;
  const page = realistic ? '#e7efe4' : theme.paperWarm;
  const turf = realistic ? '#3a8f4a' : theme.paper;
  const mark = realistic ? '#f4f4f4' : theme.axis;
  const markW = realistic ? 2 : theme.stroke;
  const playerStroke = realistic ? '#fff' : theme.paper;

  return `<svg xmlns="http://www.w3.org/2000/svg" class="diagram-football-field" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Football pitch ${home.join('-')} versus ${away.join('-')}">
  <rect width="${W}" height="${H}" fill="${page}"/>
  <rect x="${pitchX}" y="${pitchY}" width="${pitchW}" height="${pitchH}" fill="${turf}" stroke="${mark}" stroke-width="${realistic ? 3 : markW}"/>
  <line x1="${cx}" y1="${pitchY}" x2="${cx}" y2="${pitchY + pitchH}" stroke="${mark}" stroke-width="${markW}"/>
  <circle cx="${cx}" cy="${cy}" r="${pitchH * 0.14}" fill="none" stroke="${mark}" stroke-width="${markW}"/>
  <circle cx="${cx}" cy="${cy}" r="3.5" fill="${mark}"/>
  <rect x="${pitchX}" y="${cy - boxH / 2}" width="${boxW}" height="${boxH}" fill="none" stroke="${mark}" stroke-width="${markW}"/>
  <rect x="${pitchX + pitchW - boxW}" y="${cy - boxH / 2}" width="${boxW}" height="${boxH}" fill="none" stroke="${mark}" stroke-width="${markW}"/>
  <rect x="${pitchX}" y="${cy - sixH / 2}" width="${sixW}" height="${sixH}" fill="none" stroke="${mark}" stroke-width="${markW}"/>
  <rect x="${pitchX + pitchW - sixW}" y="${cy - sixH / 2}" width="${sixW}" height="${sixH}" fill="none" stroke="${mark}" stroke-width="${markW}"/>
  ${players.map((p) => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${p.r}" fill="${p.fill}" stroke="${playerStroke}" stroke-width="2"/>`).join('\n  ')}
  <text x="${pitchX + 8}" y="${pitchY - 10}" fill="${theme.accent}" font-size="16" font-family="${theme.font}">${escapeSvg(home.join('-'))}</text>
  <text x="${pitchX + pitchW - 8}" y="${pitchY - 10}" text-anchor="end" fill="${theme.secondary}" font-size="16" font-family="${theme.font}">${escapeSvg(away.join('-'))}</text>
</svg>`;
}
