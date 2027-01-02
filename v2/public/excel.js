import { button, modal, el } from './ui.js';
import { installTableScroll } from './table.js';

// Compare, preview and repair can all be wider and taller than their dialog.
function previewScroll(box, table) {
  const scroll = installTableScroll(box, table);
  const dialog = box.closest('dialog');
  function stop() {
    dialog.removeEventListener('close', stop);
    scroll.destroy();
  }
  dialog.addEventListener('close', stop);
  return stop;
}
let loader;
function excel() {
  if (!loader)
    loader = new Promise((resolve, reject) => {
      const script = el('script');
      script.src = new URL('./exceljs.min.js', import.meta.url).href;
      script.onload = () => resolve(window.ExcelJS);
      script.onerror = () => {
        loader = null;
        reject(Error('Excel tools unavailable. Try again.'));
      };
      document.head.append(script);
    });
  return loader;
}
async function download(name, columns, rows, blank, rowIds) {
  const lib = await excel();
  const book = new lib.Workbook(),
    tab = book.addWorksheet(name);
  tab.views = [{ state: 'frozen', ySplit: 1 }];
  tab.columns = columns.map((c) => ({
    header: c.label,
    width: Math.min(60, Math.max(13, c.label.length + 3, ...rows.map((r) => String(c.value(r)).length + 3))),
  }));
  for (const row of rows)
    tab.addRow(columns.map((c) => (c.excel ? c.excel(row) : String(c.value(row) ?? ''))));
  columns.forEach((column,index)=>{
    if (column.plainText) tab.getColumn(index+1).numFmt='@';
  });
  if (rowIds && !blank) {
    const match = tab.getColumn(columns.length + 1);
    match.values = ['_PlanRowId', ...rows.map((row) => row.id)];
    match.hidden = true;
  }
  tab.eachRow((row, i) =>
    row.eachCell((cell) => {
      cell.alignment = { wrapText: true, vertical: 'middle' };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: i === 1 ? 'FF154961' : i % 2 ? 'FFEAF3F9' : 'FFFFFFFF' },
      };
      if (i === 1) cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    }),
  );
  const link = el('a');
  link.href = URL.createObjectURL(
    new Blob([await book.xlsx.writeBuffer()], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
  );
  link.download = name + (blank ? ' Template' : '') + '.xlsx';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
async function read(file, headers, maxRows, rowIds, {plainValues=false}={}) {
  if (file.size > 2_000_000) throw Error('Choose a workbook smaller than 2 MB.');
  const lib = await excel(),
    book = new lib.Workbook();
  await book.xlsx.load(await file.arrayBuffer());
  const tab = book.worksheets[0];
  // Older templates omit the last switch. Keep row IDs and saved classifications.
  const hasIds = rowIds && tab?.columnCount && tab.getCell(1, tab.columnCount).value === '_PlanRowId';
  // Previous Room settings exports contain two read only policy columns.
  // Validate the complete old header before discarding their values.
  const oldRooms = rowIds && tab?.columnCount === headers.length + 1 + Number(!!hasIds) &&
    headers.join('|') === 'Unit|Venue|Open|Capacity|Buffer (min)|Shared space|Booking conditions|Source|Booking policy|Room owners';
  if (oldRooms) headers = [...headers.slice(0,8),'Always require approval','Special venue','Room owners'];
  const missingFlag = ['Staff Devt', 'IMP', 'Teaching group only'].includes(headers.at(-1)) &&
    tab?.columnCount === headers.length - (hasIds ? 0 : 1);
  if (missingFlag) headers = headers.slice(0, -1);
  const keyed =
    rowIds &&
    tab &&
    tab.columnCount === headers.length + 1 &&
    tab.getCell(1, tab.columnCount).value === '_PlanRowId';
  if (
    book.worksheets.length !== 1 ||
    !tab ||
    tab.rowCount < 1 ||
    tab.rowCount > maxRows + 1 ||
    (!keyed && tab.columnCount !== headers.length)
  )
    throw Error('Use one sheet with the template columns and up to ' + maxRows + ' rows.');
  const matrix = Array.from({ length: tab.rowCount }, (_, i) =>
    (keyed ? [...headers, '_PlanRowId'] : headers).map((_, j) => {
      const cell = tab.getCell(i + 1, j + 1);
      let value = cell.value;
      if (value && typeof value === 'object' && ('formula' in value || 'sharedFormula' in value)) {
        if (plainValues) throw Error('Use plain values instead of formulas in '+cell.address+'.');
        if (!i || value.result == null || typeof value.result === 'object')
          throw Error('No usable cached value in ' + cell.address + '. Recalculate and save in Excel.');
        value = value.result;
      }
      if (typeof value === 'boolean') value = value ? 'Yes' : 'No';
      if (
        i &&
        ['Offload %', 'Acting offload %'].includes(headers[j]) &&
        typeof value === 'number' &&
        cell.numFmt?.includes('%')
      )
        return String(Number((value * 100).toFixed(10)));
      if (i && headers[j] === 'Offload' && typeof value === 'number' && cell.numFmt?.includes('%'))
        return Number((value * 100).toFixed(10)) + '%';
      if (value != null && !['number', 'string'].includes(typeof value))
        throw Error('Use plain values in row ' + (i + 1) + '.');
      return String(value ?? '').trim();
    }),
  );
  if (keyed) {
    const seen = new Set();
    for (const row of matrix) {
      const id = row.pop();
      if (!id || id === '_PlanRowId') continue;
      if (seen.has(id)) throw Error('Duplicate row ID. Use a blank ID for a new row.');
      seen.add(id);
      row.rowId = id;
    }
  }
  if (matrix.shift().some((v, i) => v !== headers[i])) throw Error('Column names must match the template.');
  if (oldRooms) for (const row of matrix) row.splice(8,2,'');
  const filled = matrix.filter((row) => row.some(Boolean));
  if (!filled.length) throw Error('Fill at least one row below the headers before importing.');
  if (missingFlag)
    for (const row of filled) row.push('');
  return filled;
}
// Read only imports are local comparisons. Count duplicate rows independently of workbook order.
function compareRows(name, cols, rows, matrix) {
  const counts = new Map();
  for (const row of rows) {
    const key = JSON.stringify(cols.map((c) => String(c.value(row) ?? '').trim()));
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let matched = 0;
  const preview = modal('Compare ' + name.toLowerCase(), true);
  const box = el('div', null, 'preview'),
    table = el('table');
  const header = el('tr');
  header.append(el('th', 'Result'), ...cols.map((c) => el('th', c.label)));
  table.createTHead().append(header);
  const body = table.createTBody();
  for (const cells of matrix) {
    const key = JSON.stringify(cells);
    const matches = counts.get(key) ?? 0;
    if (matches) {
      matched++;
      counts.set(key, matches - 1);
    }
    const tr = el('tr');
    tr.append(el('td', matches ? 'Match' : 'Unmatched'), ...cells.map((v) => el('td', v)));
    body.append(tr);
  }
  box.append(table);
  preview.add(
    el(
      'p',
      matched +
        ' matched · ' +
        (matrix.length - matched) +
        ' unmatched · ' +
        (rows.length - matched) +
        ' saved rows absent from workbook. Saved data unchanged.',
    ),
    box,
  );
  preview.show();
  previewScroll(box, table);
}

export function excelExport({ name, rows, columns, sheet, rowIds = false, exportLabel = 'Export Excel', exportHint }) {
  const cols = columns.filter((c) => c.value);
  return button(exportLabel, () => {
    const m = modal(name + ' · Export Excel');
    if (exportHint) m.add(el('p', exportHint));
    function exportChoice(label, visible, blank = false) {
      m.add(
        button(label, async () => {
          try {
            const chosen = visible ? sheet.visibleColumns().filter((c) => c.value) : cols;
            const list = blank ? [] : visible ? sheet.visibleRows() : rows;
            if (!chosen.length || (visible && !list.length)) throw Error('No data to export.');
            await download(name, chosen, list, blank, rowIds && !visible);
            m.close();
          } catch (e) {
            m.error.textContent = e.message;
          }
        }),
      );
    }
    exportChoice('Export All', false);
    exportChoice('Export Visible', true);
    exportChoice('Export Blank', false, true);
    m.show();
  });
}

export function excelButtons({
  name,
  rows,
  columns,
  sheet,
  validate,
  onImport,
  hint,
  exportHint,
  applyLabel,
  previewText,
  previewRow,
  maxRows = 500,
  rowIds = false,
  allowReplace = false,
}) {
  const cols = columns.filter((c) => c.value);
  const exportButton = excelExport({ name, rows, columns, sheet, rowIds, exportHint });
  const importButton = button('Import Excel', () => {
    const m = modal(name + ' · Import Excel');
    if (!onImport)
      m.add(el('small', 'Import to compare with the current sheet only. Saved records cannot be changed.'));
    if (hint) m.add(el('small', hint));
    const overwrite = allowReplace
      ? m.field('Replace all rows, including removal of omitted rows', '', 'checkbox')
      : null;
    const file = m.field('Workbook (.xlsx)', '', 'file');
    const repair = el('div', null, 'preview');
    let stopRepair;
    m.add(repair);
    file.accept = '.xlsx';
    file.onchange = async () => {
      if (!file.files.length) return;
      try {
        const headers = cols.map((c) => c.label);
        const selected = file.files[0];
        stopRepair?.();
        stopRepair = null;
        repair.replaceChildren();
        m.error.textContent = '';
        const matrix = await read(
          selected,
          headers,
          onImport ? maxRows : Math.max(maxRows, rows.length),
          rowIds,
        );
        if (file.files[0] !== selected || !file.isConnected || !file.closest('dialog')?.open) return;
        if (!importButton.isConnected) throw Error('Page changed. Reopen Excel.');
        if (!onImport) {
          m.close();
          compareRows(name, cols, rows, matrix);
          return;
        }
        function stage() {
          const replaceAll = !!overwrite?.checked;
          const previewRows = validate(matrix, replaceAll) ?? matrix;
          const preview = modal('Preview ' + name.toLowerCase(), true);
          const box = el('div', null, 'preview'),
            table = el('table');
          const head = table.createTHead(), body = table.createTBody();
          for (const [i, row] of [headers, ...previewRows].entries()) {
            const tr = el('tr');
            // A keyed import can reorder rows or include only a subset.
            const current = i && previewRow ? previewRow(row) : rows[i - 1];
            row.forEach((v, j) => {
              const td = el(i ? 'td' : 'th', v);
              if (i && (!current || String(cols[j].value(current)) !== v))
                td.style.background = '#d4f5e9';
              tr.append(td);
            });
            (i ? body : head).append(tr);
          }
          box.append(table);
          preview.add(
            el('p', previewText || 'Changes are highlighted. Apply to your draft, then Save changes.'),
            box,
          );
          preview.submit(applyLabel || 'Apply to draft', () => {
            if (!importButton.isConnected) throw Error('Page changed. Preview the workbook again.');
            if (replaceAll && !confirm('Replace all rows? Omitted rows will be removed from your draft.'))
              throw Error('Replacement cancelled.');
            return onImport(matrix, replaceAll);
          });
          m.close();
          preview.show();
          previewScroll(box, table);
        }
        // Keep every submitted value editable locally if source sheet validation fails.
        function tryStage() {
          try {
            stage();
          } catch (err) {
            m.error.textContent = err.message;
            const match = /row (\d+)/i.exec(err.message);
            if (!repair.childElementCount) {
              const table = el('table');
              const titles = el('tr');
              titles.append(...headers.map((h) => el('th', h)));
              table.createTHead().append(titles);
              const body = table.createTBody();
              for (const [i, cells] of matrix.entries()) {
                const tr = el('tr');
                for (const [j, value] of cells.entries()) {
                  const td = el('td'),
                    input = el('textarea');
                  input.rows = 1;
                  input.value = value;
                  input.setAttribute('aria-label', headers[j] + ' in import row ' + (i + 1));
                  input.oninput = () => (cells[j] = input.value);
                  td.append(input);
                  tr.append(td);
                }
                body.append(tr);
              }
              const check = button('Check changes', tryStage);
              repair.before(check);
              repair.append(table);
              const stop = previewScroll(repair, table);
              stopRepair = () => { check.remove(); stop(); };
            }
            for (const row of repair.querySelectorAll('tr')) {
              const invalid = row.rowIndex > 0 && (!match || row.rowIndex === Number(match[1]));
              row.style.background = invalid ? '#ffe4e6' : '';
            }
          }
        }
        tryStage();
      } catch (e) {
        m.error.textContent = e.message;
        file.value = '';
      }
    };
    m.show();
  });
  const controls = document.createDocumentFragment();
  controls.append(importButton, exportButton);
  return controls;
}

export { read as readWorkbook, excel as excelLibrary, download as downloadWorkbook };
