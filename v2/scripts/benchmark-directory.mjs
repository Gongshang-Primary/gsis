// Run from v2 after npm run assets. Optionally pass another v2/public to compare.
// Local synthetic data only. Measure synchronous input through layout separately
// from the next animation frame. Neither measurement includes display scanout.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';

const staff = Number(process.env.GSIS_STAFF || 158);
const samples = Number(process.env.GSIS_SAMPLES || 10);
assert(Number.isInteger(staff) && staff >= 4 && Number.isInteger(samples) && samples > 0);
const subjects = ['FT', 'SS', 'EL', 'CCE EL', ...Array.from({ length: 33 }, (_, i) => 'Group ' + i)];
const assignments = [
  [
    ['SS', '4Rp'],
    ['EL', '3P'],
  ],
  [
    ['SS', '3P'],
    ['EL', '4Rp'],
  ],
  [
    ['SS', '3P'],
    ['SS', '4Rp'],
  ],
  [['CCE EL', '3P']],
];
const data = {
  deploymentAvailable: true,
  subjectHeaders: subjects,
  publishedClasses: ['3P', '4Rp'],
  user: { role: 'user' },
  people: Array.from({ length: staff }, (_, i) => ({
    id: 'example' + i,
    name: 'Example ' + i,
    active: 'Y',
    teachingAssignments: (
      assignments[i] || [
        ['EL', '3P'],
        [subjects[4 + (i % 33)], '4Rp'],
      ]
    ).map(([subject, groupName]) => ({
      subject,
      level: groupName[0],
      groupName,
    })),
  })),
};
const groups = [['current', resolve('public')]];
if (process.argv[2]) groups.unshift(['reference', resolve(process.argv[2])]);
const browser = await chromium.launch(
  process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {},
);
const errors = [];
const runs = [];
try {
  for (const [label, dir] of groups) {
    const page = await browser.newPage({
      viewport: { width: 360, height: 780 },
      serviceWorkers: 'block',
    });
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', (r) => {
      const u = new URL(r.request().url());
      if (u.origin !== 'https://directory.test') return r.abort();
      const file = u.pathname.slice(1) || 'contacts.html';
      if (file === 'contacts.js') return r.fulfill({ body: '', contentType: 'text/javascript' });
      return r.fulfill({ path: resolve(dir, file) });
    });
    await page.goto('https://directory.test');
    await page.evaluate(async (d) => {
      const { renderDirectory } = await import('./contacts-directory.js');
      const frame = () => new Promise(requestAnimationFrame);
      window.run = async () => {
        const root = document.querySelector('#page');
        const results = [];
        const measure = async (key, action) => {
          await frame();
          const start = performance.now();
          action();
          const js = performance.now();
          void document.body.offsetHeight;
          const layout = performance.now();
          await frame();
          results.push({
            key,
            js: js - start,
            layout: layout - start,
            frame: performance.now() - start,
          });
        };
        await measure('open', () => renderDirectory(root, { ...d }, { status: () => {} }));
        const click = (node, text) =>
          [...node.querySelectorAll('button')].find((b) => b.textContent === text).click();
        click(root, 'Tools');
        click(root, 'Columns');
        const dialog = root.querySelector('dialog');
        for (const label of dialog.querySelectorAll('label')) {
          const input = label.querySelector('input');
          if (input.checked !== ['TTb Name', 'Subjects', 'SS'].includes(label.textContent.trim()))
            input.click();
        }
        await measure('columns', () => click(dialog, 'Apply'));
        const grid = root.querySelector('.sheet-grid');
        const cells = grid.querySelectorAll('tbody td').length;
        const input = root.querySelector('input[type=search]');
        input.focus();
        const changes = new MutationObserver(() => {});
        changes.observe(grid, { childList: true, subtree: true });
        let churn = 0;
        const cases = [
          ['3'],
          ['3P'],
          ['3P '],
          ['3P S'],
          ['3P SS', 2],
          ['', d.people.length],
          ['4Rp SS', 2],
          ['SS 4Rp', 2],
          ['4Rs SS', 0],
          ['3P CCE EL', 1],
          ['', d.people.length],
        ];
        for (const [value, expected] of cases) {
          await measure(
            value === '' ? 'clear' : value.endsWith(' SS') || value === 'SS 4Rp' ? 'SS' : 'type',
            () => {
              input.value = value;
              input.dispatchEvent(new Event('input', { bubbles: true }));
              churn += changes.takeRecords().length;
            },
          );
          const visible = grid.querySelectorAll('tbody tr:not([hidden])');
          if (expected !== undefined && visible.length !== expected)
            throw Error('Wrong result for ' + value);
          if (document.activeElement !== input) throw Error('Lost focus');
        }
        changes.disconnect();
        if (document.body.scrollWidth > innerWidth) throw Error('Phone overflow');
        return { results, cells, churn };
      };
    }, data);
    runs.push({ label, page, values: [] });
  }
  for (let i = 0; i <= samples; i++) {
    for (const run of runs) {
      await run.page.bringToFront();
      const { results, cells, churn } = await run.page.evaluate(() => window.run());
      if (i) run.values.push(...results);
      else
        console.log(run.label, {
          staff,
          subjects: subjects.length,
          cells,
          churn,
          browser: browser.version(),
        });
    }
    runs.reverse();
  }
  assert.deepEqual(errors, []);
  const stats = (values) => {
    values.sort((a, b) => a - b);
    return [0.5, 0.95].map((p) => +values[Math.ceil(p * values.length) - 1].toFixed(2));
  };
  for (const { label, values } of runs) {
    for (const key of ['open', 'columns', 'type', 'SS', 'clear', 'input']) {
      const items = values.filter((v) =>
        key === 'input' ? !['open', 'columns'].includes(v.key) : v.key === key,
      );
      console.log(
        label,
        key,
        items.length,
        ...['js', 'layout', 'frame'].map((k) => stats(items.map((v) => v[k]))),
      );
    }
  }
} finally {
  await browser.close();
}
