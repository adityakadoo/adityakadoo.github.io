export type PropValue = string | string[];
export type PropMap = Record<string, PropValue>;

function assignProp(props: PropMap, key: string, value: string): void {
  if (key in props) {
    const prev = props[key];
    props[key] = Array.isArray(prev) ? [...prev, value] : [prev, value];
  } else {
    props[key] = value;
  }
}

export function parseKeyValues(text: string): { props: PropMap; loose: string[] } {
  const props: PropMap = {};
  const loose: string[] = [];
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    const colon = line.indexOf(':');
    let split = -1;
    if (eq === -1) split = colon;
    else if (colon === -1) split = eq;
    else split = Math.min(eq, colon);
    if (split <= 0) {
      loose.push(line);
      continue;
    }
    const key = line.slice(0, split).trim();
    if (!/^[A-Za-z_][\w().-]*$/.test(key)) {
      loose.push(line);
      continue;
    }
    let value = line.slice(split + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    assignProp(props, key, value);
  }
  return { props, loose };
}

export function parseMeta(meta?: string): Record<string, string> {
  if (!meta?.trim()) return {};
  const props: Record<string, string> = {};
  const tokenRe = /([a-zA-Z_][\w-]*)(?:=(?:"([^"]*)"|'([^']*)'|(\S+)))?/g;
  for (const match of meta.matchAll(tokenRe)) {
    props[match[1]] = match[2] ?? match[3] ?? match[4] ?? 'true';
  }
  return props;
}

export function parseBlockBody(value: string): {
  props: PropMap;
  json: unknown | undefined;
  loose: string[];
} {
  const trimmed = value.trim();
  if (!trimmed) return { props: {}, json: undefined, loose: [] };
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const json = JSON.parse(trimmed) as unknown;
      if (json && typeof json === 'object' && !Array.isArray(json)) {
        const props: PropMap = {};
        for (const [key, val] of Object.entries(json as Record<string, unknown>)) {
          if (val == null || typeof val === 'object') continue;
          props[key] = String(val);
        }
        return { props, json, loose: [] };
      }
      return { props: {}, json, loose: [] };
    } catch {
      return { ...parseKeyValues(trimmed), json: undefined };
    }
  }
  return { ...parseKeyValues(trimmed), json: undefined };
}

export function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

export function asString(value: unknown, fallback = ''): string {
  if (value == null) return fallback;
  if (Array.isArray(value)) return String(value[value.length - 1] ?? fallback);
  return String(value);
}

export function scalarProps(props: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, val] of Object.entries(props)) {
    if (val == null || typeof val === 'object') continue;
    out[key] = String(val);
  }
  return out;
}

export function asStringList(value: unknown): string[] {
  if (value == null || value === '') return [];
  if (Array.isArray(value)) return value.flatMap(asStringList);
  return [String(value)];
}

export function asNumberList(value: unknown): number[] {
  if (Array.isArray(value)) {
    return value
      .flatMap((item) => (typeof item === 'string' ? asNumberList(item) : [Number(item)]))
      .filter((n) => Number.isFinite(n));
  }
  if (typeof value === 'number' && Number.isFinite(value)) return [value];
  if (typeof value === 'string') {
    return value
      .split(/[,;\s]+/)
      .map((part) => Number(part))
      .filter((n) => Number.isFinite(n));
  }
  return [];
}
