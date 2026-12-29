import { test, expect } from '@playwright/test';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { positions } from '../public/room-positions.js';

// ExcelJS normalises merged cell borders on load. Inspect both sides of each
// doorway in the saved worksheet, using the ZIP reader bundled with ExcelJS.
const require = createRequire(import.meta.url);
const JSZip = createRequire(require.resolve('exceljs'))('jszip');

const labels = {
  N27: 'EAS Room', N28: 'EA/Store', N29: 'P&E',
  O39: 'Flexi', O40: 'Mtg Rm1', O41: 'Mtg Rm2', O42: 'FamRm',
  I64: 'LAN5', G12: 'LAN4', H46: 'LANSER', N57: 'Janitor Room',
  N58: 'Mtg Room', E48: 'L1', B53: 'Basketball Court',
};

function readMap([worksheet, styles, workbook]) {
  const parse = (xml) => new DOMParser().parseFromString(xml, 'application/xml');
  const all = (node, tag) => [...node.getElementsByTagNameNS('*', tag)];
  const sheet = parse(worksheet), format = parse(styles);
  const borders = all(format, 'borders')[0].children, formats = all(format, 'cellXfs')[0].children;
  const fills = all(format, 'fills')[0].children;
  const cells = {};
  for (const c of all(sheet, 'c')) {
    const style = formats[Number(c.getAttribute('s') || 0)];
    const border = borders[Number(style.getAttribute('borderId') || 0)];
    cells[c.getAttribute('r')] = {
      text: all(c, 't').map((t) => t.textContent).join(''),
      fill: all(fills[Number(style.getAttribute('fillId') || 0)], 'fgColor')[0]?.getAttribute('rgb'),
      edges: [...border.children].filter((side) => side.getAttribute('style')).map((side) => side.localName),
    };
  }
  return {
    cells,
    formulas: all(sheet, 'f').length,
    print: all(parse(workbook), 'definedName').find((n) => n.getAttribute('name') === '_xlnm.Print_Area')?.textContent,
  };
}

function checkMap({ cells, formulas, print }, rooms) {
  expect(formulas).toBe(0);
  expect(print).toMatch(/\$A\$1:\$R\$72$/);
  for (const [address, text] of Object.entries(labels))
    expect(cells[address]?.text.replace(/\s+/g, ' ').trim(), address).toBe(text);
  const text = Object.values(cells).map((c) => c.text).join('\n');
  expect(text).not.toContain('Unmapped sentinel');
  expect(Object.entries(cells).filter(([a, c]) => Number(a.match(/\d+$/)[0]) > 72 && c.text)).toEqual([]);
  if (rooms.length) {
    const lines = new Set(text.split('\n'));
    for (const room of rooms) {
      expect(lines.has(room.id), room.id).toBe(true);
      if (room.form) expect(lines.has(room.form), room.form).toBe(true);
    }
    if (!rooms[0].form) {
      for (const [extension, anchor] of [['H41', 'G40'], ['K29', 'J30']]) {
        expect(cells[anchor].fill, anchor).toBe('FFD9D9D9');
        expect(cells[extension].fill, extension).toBe(cells[anchor].fill);
      }
    }
  }
  const has = (cell, edge) => cells[cell]?.edges.includes(edge) || false;
  const horizontal = (above, below) => has(above, 'bottom') || has(below, 'top');
  const vertical = (left, right) => has(left, 'right') || has(right, 'left');
  for (const col of ['G', 'H', 'I'])
    expect(horizontal(col + '41', col + '42'), col + '41').toBe(col !== 'I');
  expect(horizontal('I45', 'I46')).toBe(false);
  expect(horizontal('J41', 'J42')).toBe(false);
  expect(vertical('I42', 'J42')).toBe(false);
  expect(vertical('J42', 'K42')).toBe(false);
  for (const row of [43, 44, 45, 46, 47, 48])
    expect(vertical('I' + row, 'J' + row), 'J' + row).toBe(row % 2 === 1);
  for (const col of ['F', 'H']) {
    const next = col === 'F' ? 'G' : 'I';
    expect(vertical(col + '47', next + '47')).toBe(true);
    expect(vertical(col + '48', next + '48')).toBe(false);
  }
  for (const col of ['J', 'K', 'L']) {
    expect(horizontal(col + '32', col + '33'), col + '32').toBe(col === 'K');
    expect(horizontal(col + '29', col + '30'), col + '29').toBe(col === 'L');
    expect(horizontal(col + '30', col + '31'), col + '30').toBe(col === 'L');
  }
  expect(horizontal('I30', 'I31')).toBe(true);
  for (const row of [29, 30, 31, 32]) expect(vertical('I' + row, 'J' + row)).toBe(true);
}

for (const occupied of ['empty', 'unallocated', 'allocated'])
  test('Excel layout preserves labels and door openings when ' + occupied, async ({ page }) => {
    const rooms = occupied === 'empty' ? [] : positions.map(({ id, name }) => ({
      id, name, short: 'Example',
      ...(occupied === 'allocated' ? { form: 'Form & ' + id, groups: ['<Sample>'], level: 3 } : {}),
    }));
    await page.route('https://layout.test/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<svg></svg>' });
      return route.fulfill({ path: fileURLToPath(new URL('../public' + path, import.meta.url)) });
    });
    await page.goto('https://layout.test/');
    const event = page.waitForEvent('download');
    await page.evaluate(async (rooms) => {
      const { download } = await import('./layout-excel.js');
      const svg = document.querySelector('svg');
      svg._gsisLayoutSnapshot = {
        rooms: [...rooms, { id: 'X0-00', name: 'Unmapped sentinel' }],
        colors: { 3: '#fff1ae' }, title: 'Layout example', date: '30 Dec 2026',
      };
      await download(svg);
    }, rooms);
    const file = await event;
    expect(file.suggestedFilename()).toMatch(/\.xlsx$/);
    const zip = await JSZip.loadAsync(await readFile(await file.path()), { checkCRC32: true });
    const xml = await Promise.all(['worksheets/sheet1', 'styles', 'workbook'].map((name) =>
      zip.file('xl/' + name + '.xml').async('string')));
    checkMap(await page.evaluate(readMap, xml), rooms);
  });
