import { button, modal, el } from './ui.js';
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
async function download(name, columns, rows, blank) {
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
async function read(file, headers, maxRows) {
  if (file.size > 2_000_000) throw Error('Choose a workbook smaller than 2 MB.');
  const lib = await excel(),
    book = new lib.Workbook();
  await book.xlsx.load(await file.arrayBuffer());
  const tab = book.worksheets[0];
  if (
    book.worksheets.length !== 1 ||
    !tab ||
    tab.rowCount < 1 ||
    tab.rowCount > maxRows + 1 ||
    tab.columnCount !== headers.length
  )
    throw Error('Use one sheet with the template columns and up to ' + maxRows + ' rows.');
  const matrix = Array.from({ length: tab.rowCount }, (_, i) =>
    headers.map((_, j) => {
      const cell = tab.getCell(i + 1, j + 1);
      const value = cell.value;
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
  if (matrix.shift().some((v, i) => v !== headers[i])) throw Error('Column names must match the template.');
  const filled = matrix.filter((row) => row.some(Boolean));
  if (!filled.length) throw Error('Fill at least one row below the headers before importing.');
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
  table.append(header);
  for (const cells of matrix) {
    const key = JSON.stringify(cells);
    const matches = counts.get(key) ?? 0;
    if (matches) {
      matched++;
      counts.set(key, matches - 1);
    }
    const tr = el('tr');
    tr.append(el('td', matches ? 'Match' : 'Unmatched'), ...cells.map((v) => el('td', v)));
    table.append(tr);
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
}

export function excelExport({ name, rows, columns, sheet }) {
  const cols = columns.filter((c) => c.value);
  return button('Export Excel', () => {
    const m = modal(name + ' · Export Excel');
    function exportChoice(label, visible, blank = false) {
      m.add(
        button(label, async () => {
          try {
            const chosen = visible ? sheet.visibleColumns().filter((c) => c.value) : cols;
            const list = blank ? [] : visible ? sheet.visibleRows() : rows;
            if (!chosen.length || (visible && !list.length)) throw Error('No data to export.');
            await download(name, chosen, list, blank);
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
  applyLabel,
  previewText,
  maxRows = 500,
}) {
  const cols = columns.filter((c) => c.value);
  const exportButton = excelExport({ name, rows, columns, sheet });
  const importButton = button('Import Excel', () => {
    const m = modal(name + ' · Import Excel');
    if (!onImport)
      m.add(el('small', 'Import to compare with the current sheet only. Saved records cannot be changed.'));
    if (hint) m.add(el('small', hint));
    const file = m.field('Workbook (.xlsx)', '', 'file');
    file.accept = '.xlsx';
    file.onchange = async () => {
      if (!file.files.length) return;
      try {
        const headers = cols.map((c) => c.label);
        const selected = file.files[0];
        const matrix = await read(selected, headers, onImport ? maxRows : Math.max(maxRows, rows.length));
        if (file.files[0] !== selected || !file.isConnected || !file.closest('dialog')?.open) return;
        if (!importButton.isConnected) throw Error('Page changed. Reopen Excel.');
        if (!onImport) {
          m.close();
          compareRows(name, cols, rows, matrix);
          return;
        }
        const previewRows = validate(matrix) ?? matrix;
        const preview = modal('Preview ' + name.toLowerCase(), true);
        const box = el('div', null, 'preview'),
          table = el('table');
        for (const [i, row] of [headers, ...previewRows].entries()) {
          const tr = el('tr');
          row.forEach((v, j) => {
            const td = el(i ? 'td' : 'th', v);
            if (i && (!rows[i - 1] || String(cols[j].value(rows[i - 1])) !== v))
              td.style.background = '#d4f5e9';
            tr.append(td);
          });
          table.append(tr);
        }
        box.append(table);
        preview.add(
          el('p', previewText || 'Changes are highlighted. Apply to your draft, then Save changes.'),
          box,
        );
        preview.submit(applyLabel || 'Apply to draft', () => {
          if (!importButton.isConnected) throw Error('Page changed. Preview the workbook again.');
          return onImport(matrix);
        });
        m.close();
        preview.show();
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
