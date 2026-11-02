import {
  WORLD_BBOX,
  allCountries,
  expandBBox,
  findCountry,
  geometryBBox,
  padBBox,
  type AtlasFeature,
  type BBox,
  type GeoGeometry,
} from '../../diagrams/atlas';
import { escapeSvg, resolveInk, theme } from '../../diagrams/theme';
import { asNumberList, asRecord, asString, asStringList, parseBlockBody } from '../parse-body';
import type { BlockAdapter, Visual } from '../types';

interface MapIcon {
  type: string;
  name: string;
  lat: number;
  lon: number;
  lat2?: number;
  lon2?: number;
}

interface MapRegion {
  name: string;
  fill: string;
  polygon?: { lat: number; lon: number }[];
  country?: AtlasFeature;
}

const ICON_TYPES = new Set(['city', 'pin', 'capital', 'port', 'mountain', 'arrow', 'dot']);
let mapSerial = 0;

function isColor(value: string): boolean {
  return (
    /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value) ||
    /^var\(--[a-z0-9-]+\)$/i.test(value) ||
    /^(accent|secondary|tertiary|quaternary|muted|ink|axis|paper|cream|region|red|navy)$/i.test(value)
  );
}

function parseIconLine(line: string): MapIcon | null {
  const parts = line.split(',').map((p) => p.trim());
  if (parts.length < 3) return null;
  const type = ICON_TYPES.has(parts[0].toLowerCase()) ? parts[0].toLowerCase() : 'dot';
  const hasLabel = Number.isNaN(Number(parts[1]));
  const name = hasLabel ? parts[1] : '';
  const nums = parts.slice(hasLabel ? 2 : 1).map(Number).filter((n) => Number.isFinite(n));
  if (nums.length < 2) return null;
  const icon: MapIcon = { type, name, lat: nums[0], lon: nums[1] };
  if (nums.length >= 4) {
    icon.lat2 = nums[2];
    icon.lon2 = nums[3];
  }
  return icon;
}

function parseRegionLine(line: string): MapRegion | null {
  const parts = line.split(',').map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return null;
  const name = parts[0];
  let fill = '';
  let start = 1;
  if (parts[1] && isColor(parts[1])) {
    fill = resolveInk(parts[1], theme.region);
    start = 2;
  }
  const polygon: { lat: number; lon: number }[] = [];
  for (const part of parts.slice(start)) {
    const nums = part.split(/[\s;]+/).map(Number).filter((n) => Number.isFinite(n));
    if (nums.length >= 2) polygon.push({ lat: nums[0], lon: nums[1] });
  }
  const country = polygon.length ? undefined : findCountry(name);
  return {
    name,
    fill: fill || (country ? theme.region : theme.paper),
    polygon: polygon.length ? polygon : undefined,
    country,
  };
}

function iconsFrom(spec: Record<string, unknown>): MapIcon[] {
  const out: MapIcon[] = [];
  for (const line of asStringList(spec.icon).concat(asStringList(spec.icons))) {
    const icon = parseIconLine(line);
    if (icon) out.push(icon);
  }
  const raw = spec.icons;
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string') {
        const icon = parseIconLine(item);
        if (icon) out.push(icon);
        continue;
      }
      const rec = asRecord(item);
      const lat = Number(rec.lat ?? rec.fromLat);
      const lon = Number(rec.lon ?? rec.fromLon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      const to = asRecord(rec.to);
      const lat2 = Number(rec.lat2 ?? to.lat);
      const lon2 = Number(rec.lon2 ?? to.lon);
      out.push({
        type: String(rec.type ?? rec.icon ?? 'city'),
        name: String(rec.name ?? rec.label ?? ''),
        lat,
        lon,
        ...(Number.isFinite(lat2) && Number.isFinite(lon2) ? { lat2, lon2 } : {}),
      });
    }
  }
  const points = spec.points;
  if (Array.isArray(points)) {
    for (const item of points) {
      const rec = asRecord(item);
      const lat = Number(rec.lat);
      const lon = Number(rec.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      out.push({ type: String(rec.type ?? 'city'), name: String(rec.name ?? ''), lat, lon });
    }
  }
  return out;
}

function regionsFrom(spec: Record<string, unknown>): { regions: MapRegion[]; unknown: string[] } {
  const regions: MapRegion[] = [];
  const unknown: string[] = [];
  const push = (region: MapRegion | null) => {
    if (!region) return;
    if (!region.polygon && !region.country && region.name) unknown.push(region.name);
    regions.push(region);
  };
  for (const line of asStringList(spec.region).concat(asStringList(spec.regions))) {
    push(parseRegionLine(line));
  }
  if (Array.isArray(spec.regions)) {
    for (const item of spec.regions) {
      if (typeof item === 'string') {
        push(parseRegionLine(item));
        continue;
      }
      const rec = asRecord(item);
      const name = String(rec.name ?? rec.id ?? '');
      const fill = resolveInk(String(rec.fill ?? rec.color ?? ''), theme.region);
      const polyRaw = rec.polygon ?? rec.points;
      const polygon: { lat: number; lon: number }[] = [];
      if (Array.isArray(polyRaw)) {
        for (const pt of polyRaw) {
          if (Array.isArray(pt) && pt.length >= 2) {
            polygon.push({ lat: Number(pt[0]), lon: Number(pt[1]) });
          } else {
            const p = asRecord(pt);
            const lat = Number(p.lat);
            const lon = Number(p.lon);
            if (Number.isFinite(lat) && Number.isFinite(lon)) polygon.push({ lat, lon });
          }
        }
      }
      const country = polygon.length ? undefined : findCountry(name);
      if (name && !polygon.length && !country) unknown.push(name);
      regions.push({ name, fill, polygon: polygon.length ? polygon : undefined, country });
    }
  }
  return { regions, unknown };
}

function project(lat: number, lon: number, box: BBox, frame: { x: number; y: number; w: number; h: number }) {
  const x = frame.x + ((lon - box.lonMin) / (box.lonMax - box.lonMin || 1)) * frame.w;
  const y = frame.y + ((box.latMax - lat) / (box.latMax - box.latMin || 1)) * frame.h;
  return { x, y };
}

function pathFromGeometry(
  geometry: GeoGeometry,
  box: BBox,
  frame: { x: number; y: number; w: number; h: number },
): string {
  const ringPath = (ring: number[][]) =>
    ring
      .map((pt, i) => {
        const p = project(pt[1], pt[0], box, frame);
        return `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`;
      })
      .join(' ') + ' Z';
  if (geometry.type === 'Polygon') return geometry.coordinates.map(ringPath).join(' ');
  return geometry.coordinates.flatMap((poly) => poly.map(ringPath)).join(' ');
}

function iconMark(icon: MapIcon, x: number, y: number): string {
  const fill = theme.accent;
  const stroke = theme.ink;
  switch (icon.type) {
    case 'pin':
      return `<path d="M ${x} ${y + 8} C ${x - 8} ${y - 2}, ${x - 5} ${y - 14}, ${x} ${y - 14} C ${x + 5} ${y - 14}, ${x + 8} ${y - 2}, ${x} ${y + 8} Z" fill="${fill}" stroke="${stroke}" stroke-width="1"/>
        <circle cx="${x}" cy="${y - 8}" r="2" fill="${theme.paper}"/>`;
    case 'capital':
      return `<circle cx="${x}" cy="${y}" r="7" fill="none" stroke="${fill}" stroke-width="1.5"/>
        <circle cx="${x}" cy="${y}" r="3.5" fill="${fill}"/>`;
    case 'port':
      return `<path d="M ${x} ${y - 8} L ${x + 7} ${y + 6} L ${x - 7} ${y + 6} Z" fill="${fill}" stroke="${stroke}" stroke-width="1"/>`;
    case 'mountain':
      return `<path d="M ${x - 9} ${y + 6} L ${x - 3} ${y - 7} L ${x + 1} ${y - 1} L ${x + 5} ${y - 8} L ${x + 10} ${y + 6} Z" fill="${theme.paperWarm}" stroke="${stroke}" stroke-width="1.4"/>`;
    case 'city':
      return `<rect x="${x - 4}" y="${y - 8}" width="8" height="8" fill="${fill}" stroke="${stroke}" stroke-width="1"/>
        <rect x="${x - 2}" y="${y}" width="4" height="5" fill="${fill}"/>`;
    case 'arrow':
      return `<path d="M ${x - 6} ${y} L ${x + 6} ${y} M ${x + 2} ${y - 4} L ${x + 6} ${y} L ${x + 2} ${y + 4}" fill="none" stroke="${fill}" stroke-width="1.6"/>`;
    default:
      return `<circle cx="${x}" cy="${y}" r="4.5" fill="${fill}" stroke="${theme.paper}" stroke-width="1.5"/>`;
  }
}

function fitBox(spec: Record<string, unknown>, icons: MapIcon[], regions: MapRegion[]): BBox {
  const fit = asString(spec.fit, 'features').toLowerCase();
  if (fit === 'world') return WORLD_BBOX;
  let box: BBox | null = null;
  for (const icon of icons) {
    box = expandBBox(box, icon.lon, icon.lat);
    if (icon.lon2 != null && icon.lat2 != null) box = expandBBox(box, icon.lon2, icon.lat2);
  }
  for (const region of regions) {
    if (region.country) box = geometryBBox(region.country.geometry) ?? box;
    for (const pt of region.polygon ?? []) box = expandBBox(box, pt.lon, pt.lat);
  }
  const nums = asNumberList(spec.view ?? spec.bounds);
  if (nums.length >= 4) {
    box = {
      latMin: Math.min(nums[0], nums[2]),
      lonMin: Math.min(nums[1], nums[3]),
      latMax: Math.max(nums[0], nums[2]),
      lonMax: Math.max(nums[1], nums[3]),
    };
  }
  return box ? padBBox(box) : WORLD_BBOX;
}

export function renderMapSvg(spec: Record<string, unknown>): string {
  const W = 720;
  const H = 420;
  const pad = 28;
  const frame = { x: pad, y: pad, w: W - pad * 2, h: H - pad * 2 };
  const icons = iconsFrom(spec);
  const { regions, unknown } = regionsFrom(spec);
  const box = fitBox(spec, icons, regions);
  const base = asString(
    spec.base,
    asString(spec.fit).toLowerCase() === 'world' || (!icons.length && !regions.length) ? 'world' : 'none',
  ).toLowerCase();

  const grid =
    base === 'grid'
      ? [-120, -60, 0, 60, 120]
          .map((lon) => {
            const a = project(box.latMax, lon, box, frame);
            const b = project(box.latMin, lon, box, frame);
            return `<line x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}" stroke="${theme.grid}" stroke-width="1"/>`;
          })
          .concat(
            [-60, -30, 0, 30, 60].map((lat) => {
              const a = project(lat, box.lonMin, box, frame);
              const b = project(lat, box.lonMax, box, frame);
              return `<line x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}" stroke="${theme.grid}" stroke-width="1"/>`;
            }),
          )
          .join('')
      : '';

  const world =
    base === 'world'
      ? allCountries()
          .map((country) => {
            const d = pathFromGeometry(country.geometry, box, frame);
            return `<path d="${d}" fill="${theme.region}" stroke="${theme.grid}" stroke-width="0.8"/>`;
          })
          .join('')
      : '';

  const regionPaths = regions
    .map((region) => {
      if (region.country) {
        const d = pathFromGeometry(region.country.geometry, box, frame);
        return `<path d="${d}" fill="${escapeSvg(region.fill)}" fill-opacity="0.85" stroke="${theme.axis}" stroke-width="1.2"/>`;
      }
      if (region.polygon?.length) {
        const d =
          region.polygon
            .map((pt, i) => {
              const p = project(pt.lat, pt.lon, box, frame);
              return `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`;
            })
            .join(' ') + ' Z';
        return `<path d="${d}" fill="${escapeSvg(region.fill)}" fill-opacity="0.8" stroke="${theme.axis}" stroke-width="1.2"/>`;
      }
      return '';
    })
    .join('');

  const regionLabels = regions
    .map((region) => {
      let lat = 0;
      let lon = 0;
      let n = 0;
      if (region.polygon?.length) {
        for (const pt of region.polygon) {
          lat += pt.lat;
          lon += pt.lon;
          n += 1;
        }
      } else if (region.country) {
        const bb = geometryBBox(region.country.geometry);
        if (!bb) return '';
        lat = (bb.latMin + bb.latMax) / 2;
        lon = (bb.lonMin + bb.lonMax) / 2;
        n = 1;
      }
      if (!n || !region.name) return '';
      const p = project(lat / n, lon / n, box, frame);
      return `<text x="${p.x.toFixed(1)}" y="${p.y.toFixed(1)}" text-anchor="middle" fill="${theme.ink}" font-size="12" font-family="${theme.font}">${escapeSvg(region.name)}</text>`;
    })
    .join('');

  const marks = icons
    .map((icon) => {
      const a = project(icon.lat, icon.lon, box, frame);
      let extra = '';
      if (icon.lat2 != null && icon.lon2 != null) {
        const b = project(icon.lat2, icon.lon2, box, frame);
        extra = `<line x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}" stroke="${theme.accent}" stroke-width="1.5"/>`;
      }
      const label = icon.name
        ? `<text x="${(a.x + 9).toFixed(1)}" y="${(a.y - 8).toFixed(1)}" font-size="12" font-family="${theme.font}" fill="${theme.ink}">${escapeSvg(icon.name)}</text>`
        : '';
      return `${extra}${iconMark(icon, a.x, a.y)}${label}`;
    })
    .join('');

  const warn = unknown.length
    ? `<text x="${W / 2}" y="${H - 8}" text-anchor="middle" fill="${theme.accent}" font-size="11" font-family="${theme.font}">Unknown region: ${escapeSvg(unknown.join(', '))}</text>`
    : '';

  mapSerial += 1;
  const clipId = `map-frame-${mapSerial}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" class="map-svg">
    <defs><clipPath id="${clipId}"><rect x="${frame.x}" y="${frame.y}" width="${frame.w}" height="${frame.h}"/></clipPath></defs>
    <rect width="${W}" height="${H}" fill="${theme.paper}"/>
    <rect x="${frame.x}" y="${frame.y}" width="${frame.w}" height="${frame.h}" fill="${theme.paper}" stroke="${theme.axis}" stroke-width="${theme.stroke}"/>
    <g clip-path="url(#${clipId})">
    ${grid}
    ${world}
    ${regionPaths}
    ${regionLabels}
    ${marks}
    </g>
    ${warn}
  </svg>`;
}

export const mapAdapter: BlockAdapter = {
  name: 'map',
  category: 2,
  langs: ['map'],
  parse(input) {
    const { props, json } = parseBlockBody(input.value);
    const spec = { ...asRecord(json), ...input.attributes, ...props };
    return {
      props: spec,
      caption: asString(spec.caption ?? input.attributes.caption),
    };
  },
  html(block) {
    return `<div class="svg-box map-box">${renderMapSvg(block.props)}</div>`;
  },
  caption(block) {
    if (block.caption) return block.caption;
    const n = iconsFrom(block.props).length;
    return n ? `A map with ${n} locations.` : 'A map.';
  },
  visual(block): Visual {
    return { kind: 'svg', content: renderMapSvg(block.props), width: 720, height: 420 };
  },
  frames: () => null,
  fallback: (block) => mapAdapter.caption(block),
};
