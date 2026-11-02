import { toCsv } from '../lib/content-ir/data/csv';
import {
  describeFrame,
  formatCell,
  normalizeFrame,
  type CellValue,
  type DataFrame,
  type DType,
} from '../lib/content-ir/data/frame';

const PAGE_SIZES = [25, 50, 100];

interface FramePayload {
  columns: string[];
  dtypes: DType[];
  rows: CellValue[][];
  truncated?: number;
}

interface SortKey {
  col: number;
  dir: 1 | -1;
}

type FilterOp =
  | 'contains'
  | 'not_contains'
  | 'eq'
  | 'ne'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'starts'
  | 'ends'
  | 'empty'
  | 'not_empty';

interface StackedFilter {
  id: number;
  col: number;
  op: FilterOp;
  value: string;
}

interface ViewState {
  search: string;
  sorts: SortKey[];
  filters: StackedFilter[];
  hidden: Set<number>;
  page: number;
  pageSize: number;
  describeOpen: boolean;
  columnsOpen: boolean;
  filtersOpen: boolean;
}

const EMPTY_OPS: { id: FilterOp; label: string }[] = [
  { id: 'empty', label: 'is empty' },
  { id: 'not_empty', label: 'is not empty' },
];

function opsFor(dtype: DType): { id: FilterOp; label: string }[] {
  if (dtype === 'int' || dtype === 'float') {
    return [
      { id: 'eq', label: '=' },
      { id: 'ne', label: '≠' },
      { id: 'gt', label: '>' },
      { id: 'gte', label: '≥' },
      { id: 'lt', label: '<' },
      { id: 'lte', label: '≤' },
      ...EMPTY_OPS,
    ];
  }
  if (dtype === 'bool') {
    return [
      { id: 'eq', label: 'is' },
      { id: 'ne', label: 'is not' },
      ...EMPTY_OPS,
    ];
  }
  return [
    { id: 'contains', label: 'contains' },
    { id: 'not_contains', label: 'does not contain' },
    { id: 'eq', label: 'equals' },
    { id: 'ne', label: 'does not equal' },
    { id: 'starts', label: 'starts with' },
    { id: 'ends', label: 'ends with' },
    ...EMPTY_OPS,
  ];
}

function opLabel(dtype: DType, op: FilterOp): string {
  return opsFor(dtype).find((item) => item.id === op)?.label ?? op;
}

function needsValue(op: FilterOp): boolean {
  return op !== 'empty' && op !== 'not_empty';
}

function parsePayload(root: HTMLElement): FramePayload | null {
  const script = root.querySelector('script.dataframe-data');
  if (script?.textContent?.trim()) {
    try {
      const data = JSON.parse(script.textContent) as FramePayload;
      if (Array.isArray(data.columns) && Array.isArray(data.rows)) return data;
    } catch {
      return null;
    }
  }
  const table = root.querySelector('table');
  return table ? frameFromTable(table) : null;
}

function frameFromTable(table: HTMLTableElement): FramePayload {
  const headRow = table.tHead?.rows[0] ?? table.rows[0];
  const rawHeaders = headRow ? [...headRow.cells].map((c) => (c.textContent ?? '').trim()) : [];
  const skipIndex = rawHeaders[0] === '#' ? 1 : 0;
  const columns = rawHeaders.slice(skipIndex).map((name, i) => name || `col_${i}`);
  const bodyRows = table.tBodies[0] ? [...table.tBodies[0].rows] : [...table.rows].slice(table.tHead || skipIndex ? 1 : 0);
  const rows = bodyRows.map((tr) =>
    [...tr.cells].slice(skipIndex).map((cell) => (cell.textContent ?? '').trim()),
  );
  return normalizeFrame(columns, rows);
}

function compareCells(a: CellValue, b: CellValue, dir: number): number {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  if (typeof a === 'number' && typeof b === 'number') return (a - b) * dir;
  if (typeof a === 'boolean' && typeof b === 'boolean') return (Number(a) - Number(b)) * dir;
  return String(a).localeCompare(String(b), undefined, { numeric: true }) * dir;
}

function isEmptyCell(value: CellValue): boolean {
  return value == null || value === '';
}

function filterMatch(value: CellValue, dtype: DType, filter: StackedFilter): boolean {
  if (filter.op === 'empty') return isEmptyCell(value);
  if (filter.op === 'not_empty') return !isEmptyCell(value);

  const text = formatCell(value);
  const needle = filter.value;
  const lower = text.toLowerCase();
  const want = needle.toLowerCase();

  if (filter.op === 'contains') return lower.includes(want);
  if (filter.op === 'not_contains') return !lower.includes(want);
  if (filter.op === 'starts') return lower.startsWith(want);
  if (filter.op === 'ends') return lower.endsWith(want);

  if (filter.op === 'eq' || filter.op === 'ne') {
    let hit = false;
    if (dtype === 'bool') hit = value === (want === 'true');
    else if (dtype === 'int' || dtype === 'float') {
      hit = typeof value === 'number' && Number.isFinite(value) && value === Number(needle);
    } else hit = lower === want;
    return filter.op === 'eq' ? hit : !hit;
  }

  if (typeof value !== 'number' || !Number.isFinite(value) || needle === '') return false;
  const n = Number(needle);
  if (!Number.isFinite(n)) return false;
  if (filter.op === 'gt') return value > n;
  if (filter.op === 'gte') return value >= n;
  if (filter.op === 'lt') return value < n;
  if (filter.op === 'lte') return value <= n;
  return true;
}

function fmtStat(n: number | undefined): string {
  if (n == null || !Number.isFinite(n)) return '';
  if (Number.isInteger(n)) return String(n);
  return String(Math.round(n * 1e4) / 1e4);
}

export function mountDataframe(root: HTMLElement): void {
  if (root.classList.contains('is-ready')) return;
  const payload = parsePayload(root);
  if (!payload || payload.columns.length === 0) return;

  const frame: DataFrame = {
    columns: payload.columns,
    dtypes: payload.dtypes?.length === payload.columns.length ? payload.dtypes : payload.columns.map(() => 'str'),
    rows: payload.rows,
    truncated: payload.truncated,
  };

  const state: ViewState = {
    search: '',
    sorts: [],
    filters: [],
    hidden: new Set(),
    page: 0,
    pageSize: PAGE_SIZES[0],
    describeOpen: false,
    columnsOpen: false,
    filtersOpen: false,
  };
  let nextFilterId = 1;

  const chrome = document.createElement('div');
  chrome.className = 'dataframe-chrome';
  chrome.innerHTML = `
    <input type="search" class="dataframe-search" placeholder="Search cells" aria-label="Search table" />
    <span class="dataframe-count"></span>
    <button type="button" class="dataframe-btn" data-act="filters">Filters</button>
    <button type="button" class="dataframe-btn" data-act="describe">Describe</button>
    <button type="button" class="dataframe-btn" data-act="columns">Columns</button>
    <button type="button" class="dataframe-btn" data-act="copy">Copy CSV</button>
    <button type="button" class="dataframe-btn" data-act="reset">Reset</button>
  `;

  const describeEl = document.createElement('div');
  describeEl.className = 'dataframe-panel dataframe-describe';
  describeEl.hidden = true;

  const columnsEl = document.createElement('div');
  columnsEl.className = 'dataframe-panel dataframe-columns';
  columnsEl.hidden = true;

  const filtersEl = document.createElement('div');
  filtersEl.className = 'dataframe-panel dataframe-filter-menu';
  filtersEl.hidden = true;
  filtersEl.innerHTML = `
    <form class="dataframe-filter-composer">
      <label>
        <span class="visually-hidden">Column</span>
        <select data-filter-col aria-label="Filter column">${frame.columns
          .map((name, i) => `<option value="${i}">${escape(name)}</option>`)
          .join('')}</select>
      </label>
      <label>
        <span class="visually-hidden">Operation</span>
        <select data-filter-op aria-label="Filter operation"></select>
      </label>
      <label class="dataframe-filter-value-wrap">
        <span class="visually-hidden">Value</span>
        <span data-filter-value-slot></span>
      </label>
      <button type="submit">Add</button>
    </form>
    <ul class="dataframe-filter-stack"></ul>
  `;

  const live = document.createElement('div');
  live.className = 'dataframe-scroll dataframe-live';

  const pager = document.createElement('div');
  pager.className = 'dataframe-pager';

  const snapshot = root.querySelector('.dataframe-scroll');
  if (snapshot) snapshot.classList.add('dataframe-snapshot');
  const snap = root.querySelector('.dataframe-snapshot') ?? snapshot;
  if (snap) {
    root.insertBefore(chrome, snap);
    root.insertBefore(filtersEl, snap);
    root.insertBefore(describeEl, snap);
    root.insertBefore(columnsEl, snap);
    root.insertBefore(live, snap);
    root.insertBefore(pager, snap);
  } else {
    root.append(chrome, filtersEl, describeEl, columnsEl, live, pager);
  }

  const colSelect = filtersEl.querySelector<HTMLSelectElement>('[data-filter-col]')!;
  const opSelect = filtersEl.querySelector<HTMLSelectElement>('[data-filter-op]')!;
  const valueSlot = filtersEl.querySelector<HTMLElement>('[data-filter-value-slot]')!;
  const composer = filtersEl.querySelector<HTMLFormElement>('.dataframe-filter-composer')!;
  const stackEl = filtersEl.querySelector<HTMLUListElement>('.dataframe-filter-stack')!;
  const filtersBtn = chrome.querySelector<HTMLButtonElement>('[data-act="filters"]')!;
  const searchInput = chrome.querySelector<HTMLInputElement>('.dataframe-search')!;
  const countEl = chrome.querySelector<HTMLElement>('.dataframe-count')!;

  function currentDtype(): DType {
    return frame.dtypes[Number(colSelect.value)] ?? 'str';
  }

  function syncComposerControls(): void {
    const dtype = currentDtype();
    const ops = opsFor(dtype);
    const prev = opSelect.value as FilterOp;
    opSelect.replaceChildren(
      ...ops.map((op) => {
        const option = document.createElement('option');
        option.value = op.id;
        option.textContent = op.label;
        return option;
      }),
    );
    opSelect.value = ops.some((op) => op.id === prev) ? prev : ops[0].id;
    const op = opSelect.value as FilterOp;
    const wrap = valueSlot.closest('.dataframe-filter-value-wrap') as HTMLElement;
    wrap.hidden = !needsValue(op);
    const existing = valueSlot.firstElementChild as HTMLInputElement | HTMLSelectElement | null;
    const prevValue = existing?.value ?? '';
    valueSlot.replaceChildren();
    if (!needsValue(op)) return;
    if (dtype === 'bool') {
      const select = document.createElement('select');
      select.dataset.filterValue = 'true';
      select.setAttribute('aria-label', 'Filter value');
      select.innerHTML = `<option value="true">true</option><option value="false">false</option>`;
      select.value = prevValue === 'false' ? 'false' : 'true';
      valueSlot.append(select);
      return;
    }
    const input = document.createElement('input');
    input.dataset.filterValue = 'true';
    input.setAttribute('aria-label', 'Filter value');
    input.type = dtype === 'int' || dtype === 'float' ? 'number' : 'text';
    input.value = prevValue;
    valueSlot.append(input);
  }

  function composerValue(): string {
    const field = valueSlot.querySelector<HTMLInputElement | HTMLSelectElement>('[data-filter-value]');
    return field?.value ?? '';
  }

  function renderStack(): void {
    stackEl.replaceChildren();
    for (const filter of state.filters) {
      const item = document.createElement('li');
      const dtype = frame.dtypes[filter.col];
      const valueBit = needsValue(filter.op) ? ` ${filter.value}` : '';
      item.innerHTML = `<span><code>${escape(frame.columns[filter.col])}</code> ${escape(opLabel(dtype, filter.op))}${escape(valueBit)}</span>
        <button type="button" data-remove-filter="${filter.id}" aria-label="Remove filter">Remove</button>`;
      stackEl.append(item);
    }
    filtersBtn.textContent = state.filters.length ? `Filters (${state.filters.length})` : 'Filters';
  }

  function visibleCols(): number[] {
    return frame.columns.map((_, i) => i).filter((i) => !state.hidden.has(i));
  }

  function matchingRows(): number[] {
    const cols = visibleCols();
    const q = state.search.trim().toLowerCase();
    const out: number[] = [];
    for (let r = 0; r < frame.rows.length; r++) {
      const row = frame.rows[r];
      let ok = true;
      for (const filter of state.filters) {
        if (!filterMatch(row[filter.col], frame.dtypes[filter.col], filter)) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      if (q) {
        const hit = cols.some((c) => formatCell(row[c]).toLowerCase().includes(q));
        if (!hit) continue;
      }
      out.push(r);
    }
    if (state.sorts.length) {
      out.sort((ia, ib) => {
        for (const { col, dir } of state.sorts) {
          const cmp = compareCells(frame.rows[ia][col], frame.rows[ib][col], dir);
          if (cmp) return cmp;
        }
        return ia - ib;
      });
    }
    return out;
  }

  function renderDescribe(): void {
    const stats = describeFrame(frame);
    const head = `<tr><th>column</th><th>dtype</th><th>count</th><th>nunique</th><th>mean</th><th>std</th><th>min</th><th>25%</th><th>50%</th><th>75%</th><th>max</th><th>top</th></tr>`;
    const body = stats
      .map(
        (s) =>
          `<tr>
            <th>${escape(s.column)}</th>
            <td>${s.dtype}</td>
            <td>${s.count}</td>
            <td>${s.nunique}</td>
            <td>${fmtStat(s.mean)}</td>
            <td>${fmtStat(s.std)}</td>
            <td>${fmtStat(s.min)}</td>
            <td>${fmtStat(s.q25)}</td>
            <td>${fmtStat(s.q50)}</td>
            <td>${fmtStat(s.q75)}</td>
            <td>${fmtStat(s.max)}</td>
            <td>${s.top ? escape(s.top) : ''}</td>
          </tr>`,
      )
      .join('');
    describeEl.innerHTML = `<div class="dataframe-scroll"><table class="dataframe dataframe-stats-table"><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
  }

  function renderColumns(): void {
    columnsEl.innerHTML = frame.columns
      .map((name, i) => {
        const checked = !state.hidden.has(i) ? 'checked' : '';
        return `<label><input type="checkbox" data-col="${i}" ${checked}/> ${escape(name)} <span class="dataframe-dtype">${frame.dtypes[i]}</span></label>`;
      })
      .join('');
  }

  function sortMark(col: number): string {
    const idx = state.sorts.findIndex((s) => s.col === col);
    if (idx < 0) return '';
    const arrow = state.sorts[idx].dir === 1 ? '▲' : '▼';
    return `<span class="dataframe-sort-ind" aria-hidden="true">${arrow}${state.sorts.length > 1 ? idx + 1 : ''}</span>`;
  }

  function render(): void {
    const cols = visibleCols();
    const matched = matchingRows();
    const pages = Math.max(1, Math.ceil(matched.length / state.pageSize));
    if (state.page >= pages) state.page = pages - 1;
    if (state.page < 0) state.page = 0;
    const start = state.page * state.pageSize;
    const pageRows = matched.slice(start, start + state.pageSize);

    const nameCells = cols
      .map((c) => {
        const dir = state.sorts.find((s) => s.col === c);
        const aria = dir ? (dir.dir === 1 ? 'ascending' : 'descending') : 'none';
        return `<th data-col="${c}" data-dtype="${frame.dtypes[c]}" aria-sort="${aria}">
          <button type="button" class="dataframe-sort" data-sort="${c}">
            ${escape(frame.columns[c])}
            <span class="dataframe-dtype">${frame.dtypes[c]}</span>
            ${sortMark(c)}
          </button>
        </th>`;
      })
      .join('');
    const body = pageRows
      .map((r) => {
        const cells = cols
          .map((c) => {
            const text = formatCell(frame.rows[r][c]);
            return `<td data-dtype="${frame.dtypes[c]}" title="${escape(text)}">${escape(text)}</td>`;
          })
          .join('');
        return `<tr><th class="dataframe-index">${r}</th>${cells}</tr>`;
      })
      .join('');

    live.innerHTML = `<table class="dataframe">
      <thead>
        <tr><th class="dataframe-index">#</th>${nameCells}</tr>
      </thead>
      <tbody>${body || `<tr><td colspan="${cols.length + 1}" class="dataframe-empty">No matching rows.</td></tr>`}</tbody>
    </table>`;

    const trunc = frame.truncated ? ` (of ${frame.truncated})` : '';
    countEl.textContent = `${matched.length} matching × ${cols.length} columns · ${frame.rows.length}${trunc} rows`;

    const from = matched.length === 0 ? 0 : start + 1;
    const to = Math.min(start + state.pageSize, matched.length);
    pager.innerHTML = `
      <button type="button" data-page="prev" ${state.page <= 0 ? 'disabled' : ''}>Prev</button>
      <span>${from}–${to} of ${matched.length}</span>
      <button type="button" data-page="next" ${state.page >= pages - 1 ? 'disabled' : ''}>Next</button>
      <label>Rows <select data-page-size>
        ${PAGE_SIZES.map((n) => `<option value="${n}"${n === state.pageSize ? ' selected' : ''}>${n}</option>`).join('')}
      </select></label>
    `;

    describeEl.hidden = !state.describeOpen;
    columnsEl.hidden = !state.columnsOpen;
    filtersEl.hidden = !state.filtersOpen;
    chrome.querySelector<HTMLButtonElement>('[data-act="describe"]')?.setAttribute('aria-pressed', String(state.describeOpen));
    chrome.querySelector<HTMLButtonElement>('[data-act="columns"]')?.setAttribute('aria-pressed', String(state.columnsOpen));
    filtersBtn.setAttribute('aria-pressed', String(state.filtersOpen));
    renderStack();
    if (state.describeOpen) renderDescribe();
    if (state.columnsOpen) renderColumns();
  }

  function onSort(col: number, shift: boolean): void {
    const existing = state.sorts.findIndex((s) => s.col === col);
    if (shift) {
      if (existing >= 0) {
        const cur = state.sorts[existing];
        if (cur.dir === 1) cur.dir = -1;
        else state.sorts.splice(existing, 1);
      } else {
        state.sorts.push({ col, dir: 1 });
      }
    } else if (existing === 0 && state.sorts.length === 1) {
      const cur = state.sorts[0];
      if (cur.dir === 1) cur.dir = -1;
      else state.sorts = [];
    } else {
      state.sorts = [{ col, dir: 1 }];
    }
    state.page = 0;
    render();
  }

  chrome.addEventListener('input', (ev) => {
    const t = ev.target as HTMLElement;
    if (t === searchInput) {
      state.search = searchInput.value;
      state.page = 0;
      render();
    }
  });

  chrome.addEventListener('click', async (ev) => {
    const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>('button[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'filters') {
      state.filtersOpen = !state.filtersOpen;
      if (state.filtersOpen) {
        state.describeOpen = false;
        state.columnsOpen = false;
      }
      render();
    } else if (act === 'describe') {
      state.describeOpen = !state.describeOpen;
      if (state.describeOpen) {
        state.columnsOpen = false;
        state.filtersOpen = false;
      }
      render();
    } else if (act === 'columns') {
      state.columnsOpen = !state.columnsOpen;
      if (state.columnsOpen) {
        state.describeOpen = false;
        state.filtersOpen = false;
      }
      render();
    } else if (act === 'reset') {
      state.search = '';
      searchInput.value = '';
      state.sorts = [];
      state.filters = [];
      state.hidden.clear();
      state.page = 0;
      state.describeOpen = false;
      state.columnsOpen = false;
      state.filtersOpen = false;
      render();
    } else if (act === 'copy') {
      const cols = visibleCols();
      const names = cols.map((c) => frame.columns[c]);
      const rows = matchingRows().map((r) => cols.map((c) => frame.rows[r][c]));
      try {
        await navigator.clipboard.writeText(toCsv(names, rows));
        btn.textContent = 'Copied';
        window.setTimeout(() => {
          btn.textContent = 'Copy CSV';
        }, 1200);
      } catch {
        btn.textContent = 'Copy failed';
        window.setTimeout(() => {
          btn.textContent = 'Copy CSV';
        }, 1200);
      }
    }
  });

  live.addEventListener('click', (ev) => {
    const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>('button[data-sort]');
    if (!btn) return;
    onSort(Number(btn.dataset.sort), ev.shiftKey);
  });

  colSelect.addEventListener('change', () => syncComposerControls());
  opSelect.addEventListener('change', () => syncComposerControls());

  composer.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const col = Number(colSelect.value);
    const op = opSelect.value as FilterOp;
    const value = composerValue().trim();
    if (!Number.isInteger(col) || col < 0 || col >= frame.columns.length) return;
    if (needsValue(op) && value === '') return;
    state.filters.push({ id: nextFilterId++, col, op, value });
    state.page = 0;
    const valueField = valueSlot.querySelector<HTMLInputElement>('[data-filter-value]');
    if (valueField && valueField.tagName === 'INPUT') valueField.value = '';
    render();
  });

  stackEl.addEventListener('click', (ev) => {
    const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>('[data-remove-filter]');
    if (!btn) return;
    const id = Number(btn.dataset.removeFilter);
    state.filters = state.filters.filter((item) => item.id !== id);
    state.page = 0;
    render();
  });

  columnsEl.addEventListener('change', (ev) => {
    const t = ev.target as HTMLInputElement;
    if (t.type !== 'checkbox' || t.dataset.col == null) return;
    const col = Number(t.dataset.col);
    if (t.checked) state.hidden.delete(col);
    else if (visibleCols().length > 1) state.hidden.add(col);
    else t.checked = true;
    state.page = 0;
    render();
  });

  pager.addEventListener('click', (ev) => {
    const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>('button[data-page]');
    if (!btn || btn.disabled) return;
    if (btn.dataset.page === 'prev') state.page -= 1;
    if (btn.dataset.page === 'next') state.page += 1;
    render();
  });

  pager.addEventListener('change', (ev) => {
    const t = ev.target as HTMLSelectElement;
    if (t.dataset.pageSize == null) return;
    state.pageSize = Number(t.value) || PAGE_SIZES[0];
    state.page = 0;
    render();
  });

  root.classList.add('is-ready');
  syncComposerControls();
  render();
}

function escape(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function initDataframes(scope: ParentNode = document): void {
  scope.querySelectorAll<HTMLElement>('.dataframe-view').forEach(mountDataframe);
}
