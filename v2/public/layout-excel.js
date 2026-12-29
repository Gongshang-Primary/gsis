/* Editable spatial layout, based on the supplied Layout Example workbook. */

const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
let templateFlight;
const parse = (s) => new DOMParser().parseFromString(s, 'application/xml');
const serialize = (d) => new XMLSerializer().serializeToString(d);
const children = (p, tag) => [...p.getElementsByTagNameNS(ns, tag)];
const range = (ref) => {
  const [a, b = a] = ref.split(':');
  const cell = (s) => {
    const m = s.match(/^([A-Z]+)(\d+)$/);
    return [m[1].split('').reduce((v, c) => v * 26 + c.charCodeAt(0) - 64, 0), +m[2]];
  };
  return [...cell(a), ...cell(b)];
};
const name = (c) => {
  let s = '';
  for (; c; c = Math.floor((c - 1) / 26)) s = String.fromCharCode(65 + ((c - 1) % 26)) + s;
  return s;
};
// These labels are part of classroom.svg, independent of Plan venue records.
const fixedLabels = {
  G12: 'LAN4', N27: 'EAS Room', N28: 'EA/Store', N29: 'P&E',
  O39: 'Flexi', O40: 'Mtg Rm1', O41: 'Mtg Rm2', O42: 'FamRm',
  H46: 'LANSER', E48: 'L1', N57: 'Janitor Room', N58: 'Mtg Room', I64: 'LAN5',
};

// A merged Excel edge is indivisible in some readers. End each merge before
// a doorway and draw only the wall segments present on the campus map.
const officeRanges = {
  'A1-24B': 'G40:I40', 'A1-24A': 'J40:J41', 'A1-24': 'G42:H45',
  'A1-30': 'G46:G47', 'A1-27': 'H47', 'A1-26': 'J47', 'A1-29': 'J43', 'A1-25': 'J45',
  'C1-19A': 'L29', 'C1-19': 'J30:K31', 'C1-21': 'J34:L35',
};
// Unmerged floor cells inherit the colour of the adjoining room, including
// the passage down the east side of the General Office.
const extensions = {
  'A1-24B': ['G41:I41'], 'A1-24': ['I42:I48', 'J42'],
  'A1-30': ['G48'], 'A1-27': ['H48'], 'A1-26': ['J48'], 'A1-29': ['J44'], 'A1-25': ['J46'],
  'C1-19': ['J29:K29', 'L30:L31', 'J32:L32'], 'C1-21': ['J33:L33'],
  'E2-12A': ['G10:H11'],
};
const walls = {
  // L, R, T and B mark the left, right, top and bottom of each range.
  'G10:H11': 'LRT', H12: 'LRB', I64: 'LRTB',
  'J29:K29': 'LT', L29: 'RTB', 'J30:K31': 'L', L30: 'RB', L31: 'R',
  J32: 'L', K32: 'B', L32: 'R', J33: 'L', K33: 'T', L33: 'R', 'J34:L35': 'LRB',
  'G40:I40': 'LRT', 'G41:H41': 'LB', I41: 'R', 'J40:J41': 'LRT',
  'G42:H45': 'LTB', I42: '', J42: 'B', I43: 'R', I44: '', I45: 'R',
  'E46:F47': 'LR', 'E48:F48': 'LB', 'G46:G47': 'LRT', G48: 'RB',
  H46: 'LRTB', H47: 'LRT', H48: 'LB', I46: 'L', I47: 'LR', I48: 'B',
  J43: 'LRT', J44: 'RB', J45: 'LRT', J46: 'RB', J47: 'LRT', J48: 'RB',
};
function build(template, snapshot) {
  const { rooms = [], colors = {}, title = '', date = '', version } = snapshot;
  const ids = new Map();
  for (const r of rooms) ids.set(r.id, (ids.get(r.id) || 0) + 1);
  const files = Object.fromEntries(
    Object.entries(template.files).map(([k, v]) => [
      k,
      typeof v === 'string' ? v : Uint8Array.from(atob(v.base64), (c) => c.charCodeAt(0)),
    ]),
  );
  const sheet = parse(files['xl/worksheets/sheet1.xml']),
    styles = parse(files['xl/styles.xml']),
    book = parse(files['xl/workbook.xml']);
  for (const f of children(sheet, 'f')) f.remove(); // Discard empty legacy shared-formula placeholders too.
  const data = children(sheet, 'sheetData')[0],
    merges = children(sheet, 'mergeCells')[0],
    fills = children(styles, 'fills')[0],
    borders = children(styles, 'borders')[0],
    xfs = children(styles, 'cellXfs')[0];
  const create = (doc, tag, attrs = {}) => {
    const prefix = doc.documentElement.prefix,
      n = doc.createElementNS(ns, prefix ? prefix + ':' + tag : tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    return n;
  };
  const rowMap = new Map(children(data, 'row').map((r) => [+r.getAttribute('r'), r]));
  const row = (r) => {
    if (!rowMap.has(r)) {
      const n = create(sheet, 'row', { r, ht: 15, customHeight: 1 });
      data.append(n);
      rowMap.set(r, n);
    }
    return rowMap.get(r);
  };
  const cellMap = new Map(children(data, 'c').map((c) => [c.getAttribute('r'), c]));
  const cell = (address) => {
    if (!cellMap.has(address)) {
      const c = create(sheet, 'c', { r: address });
      row(range(address)[1]).append(c);
      cellMap.set(address, c);
    }
    return cellMap.get(address);
  };
  const text = (address, value, boldFirstLine = false) => {
    const c = cell(address);
    c.replaceChildren();
    c.setAttribute('t', 'inlineStr');
    const is = create(sheet, 'is'),
      clean = String(value).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
    const append = (parent, value) => {
      const t = create(sheet, 't');
      t.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
      t.textContent = value;
      parent.append(t);
    };
    if (boldFirstLine) {
      const end = clean.indexOf('\n'),
        first = end < 0 ? clean : clean.slice(0, end),
        rest = end < 0 ? '' : clean.slice(end);
      for (const [value, bold] of [
        [first, true],
        [rest, false],
      ])
        if (value) {
          const run = create(sheet, 'r'),
            props = create(sheet, 'rPr');
          props.append(create(sheet, 'b', { val: bold ? '1' : '0' }));
          run.append(props);
          append(run, value);
          is.append(run);
        }
    } else append(is, clean);
    c.append(is);
  };
  const styleCache = new Map(),
    fillCache = new Map();
  function paint(c, color) {
    const candidate = String(color || '#ffffff')
        .replace('#', '')
        .toUpperCase(),
      rgb = /^[0-9A-F]{6}$/.test(candidate) ? candidate : 'FFFFFF';
    if (!fillCache.has(rgb)) {
      const f = create(styles, 'fill'),
        p = create(styles, 'patternFill', { patternType: 'solid' });
      p.append(create(styles, 'fgColor', { rgb: 'FF' + rgb }), create(styles, 'bgColor', { indexed: 64 }));
      f.append(p);
      fillCache.set(rgb, fills.children.length);
      fills.append(f);
    }
    const base = Number(c.getAttribute('s') || 0),
      key = base + '|' + rgb;
    if (!styleCache.has(key)) {
      const xf = xfs.children[base].cloneNode(true);
      xf.setAttribute('fillId', fillCache.get(rgb));
      xf.setAttribute('applyFill', '1');
      styleCache.set(key, xfs.children.length);
      xfs.append(xf);
    }
    c.setAttribute('s', styleCache.get(key));
  }
  const canvas = document.createElement('canvas'),
    measure = canvas.getContext('2d');
  if (measure) measure.font = '10pt Arial';
  const width = (t) => (measure ? measure.measureText(t).width : String(t).length * 7);
  const wrap = (value, pixels) =>
    String(value)
      .split('\n')
      .flatMap((line) => {
        const lines = [];
        while (width(line) > pixels && line.length > 1) {
          let cut = line.length;
          while (cut > 1 && width(line.slice(0, cut)) > pixels) cut--;
          const space = line.lastIndexOf(' ', cut);
          if (space > 0) cut = space;
          lines.push(line.slice(0, cut));
          line = line.slice(cut).trimStart();
        }
        return [...lines, line];
      });
  const height = (r) => Number(row(r).getAttribute('ht') || 15),
    setHeight = (r, h) => {
      row(r).setAttribute('ht', Math.min(409, h));
      row(r).setAttribute('customHeight', '1');
    };
  function paintArea(ref, color) {
    const [c1, r1, c2, r2] = range(ref);
    for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) paint(cell(name(c) + r), color);
  }
  function put(ref, labels, color) {
    const [c1, r1, c2, r2] = range(ref),
      lines = labels.flatMap((v, i) => wrap(v, (c2 - c1 + 1) * 70 - (i ? 8 : 15)));
    text(name(c1) + r1, labels.join('\n'), labels.length > 1);
    paintArea(ref, color);
    const actual = Array.from({ length: r2 - r1 + 1 }, (_, i) => height(r1 + i)).reduce((a, b) => a + b, 0),
      needed = lines.length * 14 + 10;
    if (needed > actual)
      for (let r = r1; r <= r2; r++) setHeight(r, height(r) + (needed - actual) / (r2 - r1 + 1));
  }
  const placements = { ...template.placements, ...officeRanges };
  const replaced = new Set(['G10:H10', ...Object.keys(officeRanges).map((id) => template.placements[id])]);
  for (const merge of children(merges, 'mergeCell'))
    if (replaced.has(merge.getAttribute('ref'))) merge.remove();
  for (const ref of [...Object.values(officeRanges), 'G10:H11', 'E48:F48'])
    if (ref.includes(':')) merges.append(create(sheet, 'mergeCell', { ref }));
  const roomColors = Object.fromEntries(
    Object.entries(placements).map(([id, ref]) => {
      const style = xfs.children[Number(cell(ref.split(':')[0]).getAttribute('s') || 0)],
        fill = fills.children[Number(style.getAttribute('fillId') || 0)],
        rgb = children(fill, 'fgColor')[0]?.getAttribute('rgb');
      return [id, rgb && rgb.length === 8 ? '#' + rgb.slice(2) : '#ffffff'];
    }),
  );
  for (const ref of [...Object.values(placements), ...Object.values(extensions).flat()])
    paintArea(ref, '#ffffff');
  const roomName = (r) => (r.name === 'Classroom' ? r.shortName || r.short || '' : r.name || '');
  const labels = (r) => [
    ...(roomName(r) ? [roomName(r)] : []),
    ...String(r.form || '')
      .split(/,\s*/)
      .filter(Boolean),
    ...(r.groups || []),
    r.id || 'Venue number missing',
  ];
  const placed = [],
    unmapped = [],
    counts = new Map();
  for (const r of rooms) {
    const g = r.geometry || r.id;
    counts.set(g, (counts.get(g) || 0) + 1);
  }
  for (const r of rooms) {
    const geometry = r.geometry || r.id,
      ref = placements[geometry];
    if (!r.id || ids.get(r.id) > 1 || !ref || counts.get(geometry) > 1) {
      unmapped.push(r);
      continue;
    }
    const color = colors[r.level] ||
      (!(r.name === 'Classroom' || r.form || r.groups?.length) ? roomColors[geometry] : '#ffffff');
    const content = labels(r);
    for (const area of extensions[geometry] || []) paintArea(area, color);
    // The Music Store spans both columns above LAN4. Its number sits beside LAN4.
    if (geometry === 'E2-12A') put('G10:H11', content.splice(0, content.length - 1), color);
    put(ref, content, color);
    placed.push({ id: r.id, range: ref });
  }
  for (const [address, value] of Object.entries(fixedLabels)) {
    text(address, value);
    const r = range(address)[1];
    setHeight(r, Math.max(height(r), wrap(value, 55).length * 14 + 6));
  }
  paintArea('E46:F48', '#fce5cd');
  const borderIds = new Map(), wallStyles = new Map();
  function wallStyle(target, sides) {
    if (!borderIds.has(sides)) {
      const border = create(styles, 'border');
      for (const edge of ['left', 'right', 'top', 'bottom']) {
        if (!sides.includes(edge[0].toUpperCase())) continue;
        const side = create(styles, edge, { style: 'thin' });
        side.append(create(styles, 'color', { rgb: 'FF222222' }));
        border.append(side);
      }
      borderIds.set(sides, borders.children.length);
      borders.append(border);
    }
    const base = Number(target.getAttribute('s') || 0), key = base + '|' + sides;
    if (!wallStyles.has(key)) {
      const xf = xfs.children[base].cloneNode(true);
      xf.setAttribute('borderId', borderIds.get(sides));
      xf.setAttribute('applyBorder', '1');
      wallStyles.set(key, xfs.children.length);
      xfs.append(xf);
    }
    target.setAttribute('s', wallStyles.get(key));
  }
  for (const [ref, sides] of Object.entries(walls)) {
    const [left, top, right, bottom] = range(ref);
    for (let r = top; r <= bottom; r++) for (let c = left; c <= right; c++) {
      const boundary = (c === left ? 'L' : '') + (c === right ? 'R' : '') +
        (r === top ? 'T' : '') + (r === bottom ? 'B' : '');
      wallStyle(cell(name(c) + r), [...sides].filter((side) => boundary.includes(side)).join(''));
    }
  }
  // The template uses unwrapped styles on several narrow static cells.
  for (const address of [...Object.keys(fixedLabels), 'G10']) {
    const target = cell(address);
    const xf = xfs.children[Number(target.getAttribute('s'))].cloneNode(true);
    children(xf, 'alignment')[0].setAttribute('wrapText', '1');
    target.setAttribute('s', xfs.children.length);
    xfs.append(xf);
  }
  text('A1', title + (version ? ' · ' + version : ''));
  text('O1', 'Updated ' + date);
  // Export literal strings consistently; discard cached formula-string types
  // and unnecessary numeric types on styled blank template cells.
  const strings = files['xl/sharedStrings.xml'] ? children(parse(files['xl/sharedStrings.xml']), 'si') : [];
  for (const c of children(data, 'c')) {
    const type = c.getAttribute('t'),
      value = children(c, 'v')[0];
    if (type === 'str') text(c.getAttribute('r'), value?.textContent || '');
    else if (type === 's') {
      const item = strings[Number(value?.textContent)];
      text(
        c.getAttribute('r'),
        item
          ? children(item, 't')
              .map((t) => t.textContent)
              .join('')
          : value?.textContent || '',
      );
    } else if (type === 'n' && !value) c.removeAttribute('t');
    else if (type === 'inlineStr' && value) value.remove();
  }
  for (const r of children(data, 'row'))
    [...r.children]
      .sort((a, b) => range(a.getAttribute('r'))[0] - range(b.getAttribute('r'))[0])
      .forEach((c) => r.append(c));
  [...data.children]
    .sort((a, b) => Number(a.getAttribute('r')) - Number(b.getAttribute('r')))
    .forEach((r) => data.append(r));
  for (const n of children(sheet, 'dimension')) n.remove();
  const end = 72; // Blank template rows below the drawing are outside the print area.
  for (const r of [...data.children]) if (Number(r.getAttribute('r')) > end) r.remove();
  sheet.documentElement.prepend(create(sheet, 'dimension', { ref: 'A1:R' + end }));
  setHeight(1, Math.max(30, wrap(title + (version ? ' · ' + version : ''), 860).length * 14 + 6));
  // Fit one page across while allowing more pages down for dense allocations.
  for (const tag of ['pageSetup', 'pageMargins', 'printOptions', 'sheetPr'])
    for (const n of children(sheet, tag)) n.remove();
  const props = create(sheet, 'sheetPr');
  props.append(create(sheet, 'pageSetUpPr', { fitToPage: 1 }));
  sheet.documentElement.prepend(props);
  sheet.documentElement.append(
    create(sheet, 'printOptions', { horizontalCentered: 1 }),
    create(sheet, 'pageMargins', { left: 0.25, right: 0.25, top: 0.25, bottom: 0.25, header: 0, footer: 0 }),
    create(sheet, 'pageSetup', { paperSize: 9, orientation: 'portrait', fitToWidth: 1, fitToHeight: 0 }),
  );
  // Page settings precede drawings in the worksheet schema.
  for (const drawing of children(sheet, 'drawing')) sheet.documentElement.append(drawing);
  let names = children(book, 'definedNames')[0];
  if (!names) {
    names = create(book, 'definedNames');
    book.documentElement.append(names);
  }
  const printArea = create(book, 'definedName', { name: '_xlnm.Print_Area', localSheetId: 0 });
  printArea.textContent = "'Layout'!$A$1:$R$" + end;
  names.append(printArea);
  for (const n of [fills, borders, xfs, merges]) n.setAttribute('count', n.children.length);
  files['xl/worksheets/sheet1.xml'] = serialize(sheet);
  files['xl/styles.xml'] = serialize(styles);
  files['xl/workbook.xml'] = serialize(book);
  return { blob: packageFiles(files), placed, unmapped: unmapped.map((r) => r.id) };
}
export async function download(svg) {
  const snapshot = svg?._gsisLayoutSnapshot;
  if (!snapshot) throw Error('Wait for the layout to finish loading.');
  if (!templateFlight)
    templateFlight = fetch(new URL('./layout-excel-template.json',import.meta.url))
      .then((r) => {
        if (!r.ok) throw Error('Excel template could not load. Try again.');
        return r.json();
      })
      .catch((e) => {
        templateFlight = null;
        throw e;
      });
  const result = build(await templateFlight, snapshot),
    url = URL.createObjectURL(result.blob),
    a = document.createElement('a');
  a.href = url;
  a.download =
    ('GSiS Layout ' + (snapshot.version || snapshot.title)).replace(/[\\/:*?"<>|]/g, '-') + '.xlsx';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return result;
}
function packageFiles(files) {
  const enc = new TextEncoder(),
    parts = [],
    central = [];
  let offset = 0;
  const header = (size, fields) => {
    const b = new Uint8Array(size),
      v = new DataView(b.buffer);
    for (const [at, value, width] of fields)
      width === 2 ? v.setUint16(at, value, true) : v.setUint32(at, value, true);
    return b;
  };
  for (const [path, content] of Object.entries(files)) {
    const name = enc.encode(path),
      data =
        content instanceof Uint8Array
          ? content
          : enc.encode(
              String(content)
                .replace(/^\uFEFF/, '')
                .startsWith('<?xml')
                ? String(content).replace(/^\uFEFF/, '')
                : '<?xml version="1.0" encoding="UTF-8"?>' + content,
            );
    let crc = 0xffffffff;
    for (const byte of data) {
      crc ^= byte;
      for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    crc = (crc ^ 0xffffffff) >>> 0;
    const local = header(30, [
      [0, 0x04034b50, 4],
      [4, 20, 2],
      [14, crc, 4],
      [18, data.length, 4],
      [22, data.length, 4],
      [26, name.length, 2],
    ]);
    const dir = header(46, [
      [0, 0x02014b50, 4],
      [4, 20, 2],
      [6, 20, 2],
      [16, crc, 4],
      [20, data.length, 4],
      [24, data.length, 4],
      [28, name.length, 2],
      [42, offset, 4],
    ]);
    parts.push(local, name, data);
    central.push(dir, name);
    offset += local.length + name.length + data.length;
  }
  const size = central.reduce((n, b) => n + b.length, 0),
    count = Object.keys(files).length;
  return new Blob(
    [
      ...parts,
      ...central,
      header(22, [
        [0, 0x06054b50, 4],
        [8, count, 2],
        [10, count, 2],
        [12, size, 4],
        [16, offset, 4],
      ]),
    ],
    { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
  );
}
