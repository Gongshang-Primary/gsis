import { button, el } from './ui.js';
import { sheet } from './table.js';

export function publishedView(root, plan) {
  const toolbar = el('div', null, 'toolbar');
  const grid = el('div');
  const refresh = button('Refresh', () => location.reload());
  root.replaceChildren(toolbar, grid);
  if (!plan) {
    toolbar.append(el('p', 'No published plan is available.'), refresh);
    return;
  }

  const label = el('label', 'Published report ');
  const select = el('select');
  for (const { title } of plan.reports) select.add(new Option(title, title));
  label.append(select);
  toolbar.append(label, el('span', plan.name + ' · Revision ' + plan.revision), refresh);
  let table;
  function display() {
    table?.destroy();
    const report = plan.reports[select.selectedIndex];
    if (!report.rows.length) {
      grid.replaceChildren(el('p', 'No entries in this report.'));
      return;
    }
    table = sheet(grid, {
      key: 'published-' + report.title,
      columns: report.headers.map((heading, i) => ({
        key: 'column-' + i, label: heading, pin: i === 0, value: (row) => row.cells[i],
      })),
      rows: report.rows.map((cells, id) => ({ id, cells })),
    });
  }
  select.onchange = display;
  display();
}
