import countries from './data/countries.json';

export interface AtlasFeature {
  name: string;
  iso: string;
  aliases: string[];
  geometry: GeoGeometry;
}

export type GeoGeometry =
  | { type: 'Polygon'; coordinates: number[][][] }
  | { type: 'MultiPolygon'; coordinates: number[][][][] };

export interface BBox {
  lonMin: number;
  lonMax: number;
  latMin: number;
  latMax: number;
}

interface AtlasFile {
  features: {
    properties: { name: string; iso: string; aliases?: string[] };
    geometry: GeoGeometry;
  }[];
}

const atlas = countries as AtlasFile;

function norm(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const byName = new Map<string, AtlasFeature>();

for (const feature of atlas.features) {
  const item: AtlasFeature = {
    name: feature.properties.name,
    iso: feature.properties.iso,
    aliases: feature.properties.aliases ?? [],
    geometry: feature.geometry,
  };
  byName.set(norm(item.name), item);
  byName.set(norm(item.iso), item);
  for (const alias of item.aliases) byName.set(norm(alias), item);
}

export function allCountries(): AtlasFeature[] {
  return [...new Map([...byName.values()].map((c) => [c.iso, c])).values()];
}

export function findCountry(name: string): AtlasFeature | undefined {
  return byName.get(norm(name));
}

export function expandBBox(box: BBox | null, lon: number, lat: number): BBox {
  if (!box) return { lonMin: lon, lonMax: lon, latMin: lat, latMax: lat };
  return {
    lonMin: Math.min(box.lonMin, lon),
    lonMax: Math.max(box.lonMax, lon),
    latMin: Math.min(box.latMin, lat),
    latMax: Math.max(box.latMax, lat),
  };
}

export function geometryBBox(geometry: GeoGeometry): BBox | null {
  let box: BBox | null = null;
  const walkRing = (ring: number[][]) => {
    for (const pt of ring) box = expandBBox(box, pt[0], pt[1]);
  };
  if (geometry.type === 'Polygon') {
    for (const ring of geometry.coordinates) walkRing(ring);
  } else {
    for (const poly of geometry.coordinates) {
      for (const ring of poly) walkRing(ring);
    }
  }
  return box;
}

export function padBBox(box: BBox, pad = 0.12): BBox {
  const lonSpan = Math.max(box.lonMax - box.lonMin, 0.4);
  const latSpan = Math.max(box.latMax - box.latMin, 0.4);
  return {
    lonMin: box.lonMin - lonSpan * pad,
    lonMax: box.lonMax + lonSpan * pad,
    latMin: box.latMin - latSpan * pad,
    latMax: box.latMax + latSpan * pad,
  };
}

export const WORLD_BBOX: BBox = { lonMin: -170, lonMax: 170, latMin: -70, latMax: 80 };
