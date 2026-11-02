import {
  frameFromObjects,
  isRecord,
  isTabular,
  payloadJson,
} from '../lib/content-ir/data/frame';
import { mountDataframe } from './dataframe-viewer';

function parseJson(root: HTMLElement): unknown {
  const script = root.querySelector('script.json-data');
  if (!script?.textContent?.trim()) return undefined;
  try {
    return JSON.parse(script.textContent) as unknown;
  } catch {
    return undefined;
  }
}

function getAtPath(root: unknown, path: string): unknown {
  if (path === '$' || path === '') return root;
  let cur: unknown = root;
  let i = 1;
  while (i < path.length && cur != null) {
    if (path[i] === '.') {
      i += 1;
      let key = '';
      while (i < path.length && path[i] !== '.' && path[i] !== '[') {
        key += path[i];
        i += 1;
      }
      cur = isRecord(cur) ? cur[key] : undefined;
    } else if (path[i] === '[') {
      const end = path.indexOf(']', i);
      const idx = Number(path.slice(i + 1, end));
      cur = Array.isArray(cur) ? cur[idx] : undefined;
      i = end + 1;
    } else {
      i += 1;
    }
  }
  return cur;
}

function selfSearchText(node: HTMLElement): string {
  if (node.matches('.json-leaf-row')) return node.textContent ?? '';
  const summary = node.querySelector(':scope > summary');
  if (!summary) return node.dataset.jsonPath ?? '';
  return [...summary.childNodes]
    .filter((child) => child.nodeType === Node.TEXT_NODE || (child instanceof HTMLElement && !child.matches('button')))
    .map((child) => child.textContent ?? '')
    .join(' ');
}

function applySearch(live: HTMLElement, query: string): void {
  const nodes = [...live.querySelectorAll<HTMLElement>('[data-json-path]')];
  if (!query.trim()) {
    for (const node of nodes) node.classList.remove('json-hidden', 'json-match');
    return;
  }
  const needle = query.trim().toLowerCase();
  const matched = new Set<HTMLElement>();
  for (const node of nodes) {
    const blob = `${selfSearchText(node)} ${node.dataset.jsonPath ?? ''}`.toLowerCase();
    if (blob.includes(needle)) matched.add(node);
  }
  const keep = new Set<HTMLElement>(matched);
  for (const node of matched) {
    node.querySelectorAll<HTMLElement>('[data-json-path]').forEach((child) => keep.add(child));
    let parent: HTMLElement | null = node.parentElement;
    while (parent && parent !== live) {
      if (parent.hasAttribute('data-json-path')) keep.add(parent);
      if (parent instanceof HTMLDetailsElement) parent.open = true;
      parent = parent.parentElement;
    }
    if (node instanceof HTMLDetailsElement) node.open = true;
  }
  for (const node of nodes) {
    node.classList.toggle('json-match', matched.has(node));
    node.classList.toggle('json-hidden', !keep.has(node));
  }
}

function flash(btn: HTMLButtonElement, label: string): void {
  const prev = btn.textContent;
  btn.textContent = label;
  window.setTimeout(() => {
    btn.textContent = prev;
  }, 1200);
}

function mountTable(host: HTMLElement, records: Record<string, unknown>[]): void {
  let mount = host.querySelector<HTMLElement>(':scope > .json-table-mount');
  if (!mount) {
    mount = document.createElement('div');
    mount.className = 'json-table-mount';
    host.append(mount);
  }
  if (mount.querySelector('.dataframe-view.is-ready')) {
    mount.replaceChildren();
    return;
  }
  const view = document.createElement('div');
  view.className = 'dataframe-view';
  view.dataset.source = 'json';
  const script = document.createElement('script');
  script.type = 'application/json';
  script.className = 'dataframe-data';
  script.textContent = payloadJson(frameFromObjects(records));
  view.append(script);
  mount.replaceChildren(view);
  mountDataframe(view);
}

function mountJsonView(root: HTMLElement): void {
  if (root.classList.contains('is-ready')) return;
  const value = parseJson(root);
  const live = root.querySelector<HTMLElement>('.json-live');
  if (!live) return;

  const toolbar = document.createElement('div');
  toolbar.className = 'json-toolbar dataframe-chrome';
  toolbar.innerHTML = `
    <input type="search" class="json-search" placeholder="Search keys and values" aria-label="Search JSON" />
    <button type="button" data-act="expand">Expand all</button>
    <button type="button" data-act="collapse">Collapse all</button>
    <button type="button" data-act="copy-json">Copy JSON</button>
    <button type="button" data-act="copy-path">Copy path</button>
  `;
  const snapshot = root.querySelector('.json-snapshot');
  root.insertBefore(toolbar, snapshot ?? live);

  let lastPath = '$';

  toolbar.addEventListener('input', (ev) => {
    const t = ev.target as HTMLInputElement;
    if (!t.classList.contains('json-search')) return;
    applySearch(live, t.value);
  });

  toolbar.addEventListener('click', async (ev) => {
    const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>('button[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'expand') {
      live.querySelectorAll('details.json-tree').forEach((el) => {
        (el as HTMLDetailsElement).open = true;
      });
    } else if (act === 'collapse') {
      live.querySelectorAll('details.json-tree').forEach((el) => {
        (el as HTMLDetailsElement).open = false;
      });
    } else if (act === 'copy-json') {
      try {
        await navigator.clipboard.writeText(JSON.stringify(value, null, 2));
        flash(btn, 'Copied');
      } catch {
        flash(btn, 'Copy failed');
      }
    } else if (act === 'copy-path') {
      try {
        await navigator.clipboard.writeText(lastPath);
        flash(btn, 'Copied');
      } catch {
        flash(btn, 'Copy failed');
      }
    }
  });

  live.addEventListener('click', (ev) => {
    const tableBtn = (ev.target as HTMLElement).closest<HTMLButtonElement>('button.json-as-table');
    if (tableBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      const path = tableBtn.dataset.jsonTable ?? '$';
      const found = getAtPath(value, path);
      if (isTabular(found)) {
        const host = tableBtn.closest('details.json-tree') ?? live;
        mountTable(host as HTMLElement, found);
      }
      return;
    }
    const node = (ev.target as HTMLElement).closest<HTMLElement>('[data-json-path]');
    if (node?.dataset.jsonPath) lastPath = node.dataset.jsonPath;
    const key = (ev.target as HTMLElement).closest('.json-key');
    if (key && node?.dataset.jsonPath) {
      lastPath = node.dataset.jsonPath;
      void navigator.clipboard.writeText(lastPath).catch(() => undefined);
    }
  });

  root.classList.add('is-ready');
}

function initExplorers(scope: ParentNode): void {
  scope.querySelectorAll<HTMLElement>('.data-explorer').forEach((el) => {
    if (el.classList.contains('is-ready')) return;
    const def = el.dataset.default === 'tree' ? 'tree' : 'table';
    el.classList.add('is-ready', def === 'tree' ? 'is-tree' : 'is-table');
    el.querySelector('.data-explorer-switch')?.addEventListener('click', (ev) => {
      const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>('button[data-view]');
      if (!btn?.dataset.view) return;
      const view = btn.dataset.view;
      el.classList.toggle('is-table', view === 'table');
      el.classList.toggle('is-tree', view === 'tree');
      el.querySelectorAll<HTMLButtonElement>('button[data-view]').forEach((b) => {
        b.setAttribute('aria-pressed', String(b.dataset.view === view));
      });
    });
  });
}

export function initJsonTrees(scope: ParentNode = document): void {
  initExplorers(scope);
  scope.querySelectorAll<HTMLElement>('.json-view').forEach(mountJsonView);
}
