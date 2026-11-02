import { escapeHtml } from '../html';

export function jsonPayloadScript(value: unknown): string {
  return JSON.stringify(value).replaceAll('<', '\\u003c');
}

function typeLabel(value: unknown): string {
  if (value == null) return 'null';
  if (Array.isArray(value)) return `array[${value.length}]`;
  if (typeof value === 'object') return `object{${Object.keys(value as object).length}}`;
  return typeof value;
}

function leafHtml(value: unknown): string {
  if (value == null) return `<span class="json-leaf json-null">null</span>`;
  if (typeof value === 'boolean') {
    return `<span class="json-leaf json-bool">${value}</span>`;
  }
  if (typeof value === 'number') {
    return `<span class="json-leaf json-number">${escapeHtml(String(value))}</span>`;
  }
  return `<span class="json-leaf json-string">${escapeHtml(JSON.stringify(value))}</span>`;
}

function pathAttr(path: string): string {
  return escapeHtml(path);
}

export function jsonTreeHtml(value: unknown, path = '$', depth = 0, key?: string): string {
  const open = depth < 1 ? ' open' : '';
  const keyHtml = key != null ? `<span class="json-key">${escapeHtml(key)}</span> ` : '';
  if (value == null || typeof value !== 'object') {
    return `<div class="json-node json-leaf-row" data-json-path="${pathAttr(path)}">${keyHtml}${leafHtml(value)}</div>`;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) {
      return `<div class="json-node json-leaf-row" data-json-path="${pathAttr(path)}">${keyHtml}<span class="json-leaf">[]</span></div>`;
    }
    const items = value
      .map((item, i) => `<li>${jsonTreeHtml(item, `${path}[${i}]`, depth + 1, String(i))}</li>`)
      .join('');
    const tableBtn = isTabularArray(value)
      ? `<button type="button" class="json-as-table" data-json-table="${pathAttr(path)}">Table</button>`
      : '';
    return `<details${open} class="json-tree" data-json-path="${pathAttr(path)}" data-json-kind="array">
      <summary>${keyHtml}<span class="json-type">${typeLabel(value)}</span>${tableBtn}</summary>
      <ul>${items}</ul>
    </details>`;
  }
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length === 0) {
    return `<div class="json-node json-leaf-row" data-json-path="${pathAttr(path)}">${keyHtml}<span class="json-leaf">{}</span></div>`;
  }
  const items = entries
    .map(([k, v]) => {
      const child = path === '$' ? `$.${k}` : `${path}.${k}`;
      return `<li>${jsonTreeHtml(v, child, depth + 1, k)}</li>`;
    })
    .join('');
  return `<details${open} class="json-tree" data-json-path="${pathAttr(path)}" data-json-kind="object">
    <summary>${keyHtml}<span class="json-type">${typeLabel(value)}</span></summary>
    <ul>${items}</ul>
  </details>`;
}

function isTabularArray(value: unknown[]): boolean {
  return value.length > 0 && value.every((row) => row && typeof row === 'object' && !Array.isArray(row));
}

export function jsonViewHtml(value: unknown, source = 'json'): string {
  const pretty = escapeHtml(JSON.stringify(value, null, 2));
  return `<div class="json-view" data-source="${escapeHtml(source)}">
    <script type="application/json" class="json-data">${jsonPayloadScript(value)}</script>
    <pre class="json-snapshot">${pretty}</pre>
    <div class="json-live">${jsonTreeHtml(value)}</div>
  </div>`;
}
