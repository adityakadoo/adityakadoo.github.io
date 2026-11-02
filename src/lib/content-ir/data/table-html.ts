import { escapeHtml } from '../html';
import { formatCell, SNAPSHOT_ROWS, type DataFrame } from './frame';

export function dataframeSnapshotHtml(frame: DataFrame, source: string): string {
  const shown = frame.rows.slice(0, SNAPSHOT_ROWS);
  const head = `<th class="dataframe-index">#</th>${frame.columns
    .map(
      (c, i) =>
        `<th data-col="${escapeHtml(c)}" data-dtype="${frame.dtypes[i]}">${escapeHtml(c)}</th>`,
    )
    .join('')}`;
  const body = shown
    .map((row, r) => {
      const cells = row
        .map((cell, i) => {
          const text = formatCell(cell);
          return `<td data-dtype="${frame.dtypes[i]}" title="${escapeHtml(text)}">${escapeHtml(text)}</td>`;
        })
        .join('');
      return `<tr><th class="dataframe-index">${r}</th>${cells}</tr>`;
    })
    .join('');
  const more =
    frame.rows.length > SNAPSHOT_ROWS
      ? `<p class="dataframe-more">${frame.rows.length - SNAPSHOT_ROWS} more rows on the live page.</p>`
      : '';
  const trunc = frame.truncated
    ? `<p class="dataframe-more">Showing first ${frame.rows.length} of ${frame.truncated} rows.</p>`
    : '';
  return `<div class="dataframe-view" data-source="${escapeHtml(source)}">
    <script type="application/json" class="dataframe-data">${payloadInScript(frame)}</script>
    <div class="dataframe-scroll dataframe-snapshot">
      <table class="dataframe">
        <thead><tr>${head}</tr></thead>
        <tbody>${body}</tbody>
      </table>
      ${more}${trunc}
    </div>
  </div>`;
}

function payloadInScript(frame: DataFrame): string {
  return JSON.stringify({
    columns: frame.columns,
    dtypes: frame.dtypes,
    rows: frame.rows,
    truncated: frame.truncated,
  }).replaceAll('<', '\\u003c');
}

export { payloadJson } from './frame';
