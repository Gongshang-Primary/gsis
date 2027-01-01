import { test, expect } from '@playwright/test';
import { DatabaseSync } from 'node:sqlite';
import { readFile } from 'node:fs/promises';
import { Suite } from '../server/suite.mjs';
import { readRoster, writeRoster } from '../server/suite-roster-storage.mjs';
import { emptyDay } from '../public/suite-roster-policy.js';

// All browser traffic stays in the test harness. Only credentials and the
// transport are simulated. Run each real Suite command inside one transaction,
// in the same serial order as a single school Durable Object.
const count = 30;
const date = '2099-01-05';
function school() {
  const db = new DatabaseSync(':memory:');
  const sql = {
    exec(query, ...args) {
      const rows = db.prepare(query).all(...args);
      rows.toArray = () => rows.slice();
      return rows;
    },
  };
  const suite = new Suite(sql, { ADMIN_EMAILS: 'admin@gsps.edu.sg,second@gsps.edu.sg' });
  db.exec('CREATE TABLE publications(data TEXT); CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  const day = emptyDay(date);
  const staff = Array.from({ length: 200 }, (_, i) => ({
    id: 's' + i, email: 'synthetic' + i + '@gsps.edu.sg', name: 'Fixture ' + i,
  }));
  for (const { id, name, email } of staff) {
    sql.exec('INSERT INTO contact_profiles VALUES(?,?)', id, JSON.stringify({ directoryName: name, email }));
    day.staff.push({ id, name, group: 'EO', quota: '6', available: '0-16' });
    day.lessons.push({ id:'l' + id, subject:'Math', className:'1A', periods:'1,3,6', teachers:[id] });
  }
  writeRoster(sql, { days: { [date]: day } });
  function request(actor, action, body) {
    db.exec('BEGIN');
    try {
      const result = suite.run('roster', action, actor, body);
      db.exec('COMMIT');
      return result;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  return { db, sql, staff, day, request };
}

test('30 simultaneous reports on a 200 staff timetable share one base and retain every receipt', async ({ browser }) => {
  test.setTimeout(120000);
  const { db, sql, staff, day, request } = school();
  const contexts = [], pages = [], errors = [], durations = [], attempts = [];
  const files = new Map();
  const gate = Promise.withResolvers();
  const arrived = new Set();
  let gateTimer;
  const startPage = async (i) => {
    const actor = { email: staff[i].email, role: 'user' };
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers:'block' });
    contexts.push(context);
    const page = await context.newPage();
    pages[i] = page;
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', async (route) => {
      const { origin, pathname } = new URL(route.request().url());
      if (origin !== 'https://roster.test') return route.abort();
      if (pathname === '/') return route.fulfill({
        contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><main></main><output></output>',
      });
      if (pathname === '/api/state') return route.fulfill({ json: request(actor, 'state') });
      if (pathname === '/api/report') {
        const body = route.request().postDataJSON();
        attempts.push({ i, body });
        // A duplicate attempt must never stand in for another session.
        arrived.add(i);
        if (arrived.size === count) gate.resolve(true);
        if (!(await gate.promise))
          return route.fulfill({ status: 408, json: { error: 'The test burst timed out.' } });
        const start = performance.now();
        try {
          const result = request(actor, 'report', body);
          durations.push(performance.now() - start);
          if (result.rows.length !== 1 || result.rows[0].email !== actor.email)
            errors.push('Incorrectly scoped receipt');
          // Drop one reply after commit. The real reporter must retry the same ID.
          if (i === 0 && attempts.filter(a => a.body.requestId === body.requestId).length <=
            (body.absenceEntry.id ? 2 : 1)) return route.abort();
          return route.fulfill({ json: result });
        } catch (error) {
          errors.push(error.message);
          return route.fulfill({ status: error.status || 500, json: { error: error.message } });
        }
      }
      if (!/^\/[\w.-]+\.js$/.test(pathname)) return route.abort();
      if (!files.has(pathname)) files.set(pathname, readFile(new URL('../public' + pathname, import.meta.url)));
      return route.fulfill({ contentType: 'text/javascript', body: await files.get(pathname) });
    });
    await page.goto('https://roster.test/');
    await page.evaluate(async (day) => {
      const { absenceCalendar } = await import('/suite-absence-calendar.js');
      const { reporter } = await import('/roster-reports.js');
      async function api(action, body) {
        const res = await fetch('/api/' + action, body && {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        });
        const result = await res.json();
        if (!res.ok) throw Object.assign(Error(result.error), { status: res.status });
        return result;
      }
      const ctx = await api('state');
      const report = reporter(ctx, api);
      ctx.save = ({ absenceEntry }) => report(absenceEntry);
      ctx.status = text => { document.querySelector('output').textContent = text; };
      const ui = { tools: document.querySelector('main') };
      const select = date => absenceCalendar(ctx, ui, date, select, 'Report');
      select(day);
    }, date);
    for (const n of [1, 3, 6]) await page.locator('[data-period="' + n + '"]').click();
  };
  try {
    // Stagger browser startup for small runners, never the burst itself.
    for (let i = 0; i < count; i += 5)
      await Promise.all(Array.from({ length: 5 }, (_, n) => startPage(i+n)));
    const started = performance.now();
    gateTimer = setTimeout(() => gate.resolve(false), 20000);
    const allArrived = gate.promise.then(ready => {
      clearTimeout(gateTimer);
      if (ready) return;
      const missing = pages.flatMap((_, i) => arrived.has(i) ? [] : [i]);
      throw Error('No report within 20 seconds from browser sessions ' + missing.join(', '));
    });
    await Promise.all([allArrived, ...pages.map(async page => {
      await page.getByRole('button', { name:"I'm not available during the above selected periods" }).click();
      await page.getByRole('button', { name:'Submit absence' }).click();
      await expect(page.locator('output')).toContainText('Absence saved', { timeout: 30000 });
      await expect(page.locator('tbody')).toContainText('P1, P3, P6');
    })]);
    const elapsed = performance.now() - started;
    expect(errors).toEqual([]);
    expect(attempts).toHaveLength(count + 1);
    expect(attempts.every(x => x.body.revision === 0)).toBe(true);
    expect(attempts.filter(a => a.i === 0)[1].body).toEqual(attempts.filter(a => a.i === 0)[0].body);
    const after = readRoster(sql);
    expect(after.days[date]).toEqual(day);
    expect(after.absenceCalendar).toHaveLength(count);
    expect(after.absenceCalendar.map(r => r.email).sort()).toEqual(staff.slice(0, count).map(r => r.email).sort());
    for (const row of after.absenceCalendar) expect(row.periods).toEqual([1, 3, 6]);
    expect(sql.exec('SELECT * FROM roster_report_receipts')).toHaveLength(count);
    expect(sql.exec("SELECT * FROM suite_history WHERE action='Report absence'")).toHaveLength(count);
    expect(sql.exec("SELECT revision FROM suite_documents WHERE module='roster'")[0].revision).toBe(count);
    durations.sort((a,b) => a-b);
    console.log('Synthetic Roster burst', { sessions:count, staff:200, attempts:attempts.length,
      browserMs:Math.round(elapsed), sqliteP95ms:durations[Math.ceil(.95*durations.length)-1].toFixed(2) });

    // Exercise the review separately so its timings never count toward the burst.
    const first = pages[0];
    const click = name => first.getByRole('button', { name,exact:true }).click();
    const choose = async picks => {
      for (const n of picks) await first.locator('[data-period="' + n + '"]').click();
      await click("I'm not available during the above selected periods");
    };
    await choose([1, 3, 6]);
    await expect(first.getByRole('alert')).toContainText('already saved');
    await expect(first.getByRole('button',{name:'Merge into existing'})).toHaveCount(0);
    await click('Keep existing');
    await choose([3, 4]);
    await expect(first.getByText('Merged report · P1, P3, P4, P6')).toBeVisible();
    await click('Edit existing');
    const dialog = first.getByRole('dialog');
    await expect(dialog.locator('[data-period][aria-pressed="true"]')).toHaveCount(3);
    await dialog.getByRole('button',{ name:'Cancel' }).click();
    expect(attempts).toHaveLength(count + 1);

    // Lose the first reply and the automatic retry after the merge committed.
    // Checking the receipt must use the exact same payload and cause no extra edit.
    await click('Merge into existing');
    await expect(dialog).toContainText('After merge · P1, P3, P4, P6');
    expect(attempts).toHaveLength(count + 1);
    await click('Save merged absence');
    await expect(dialog).toHaveCount(0);
    await expect(first.getByRole('alert')).toContainText('Save unconfirmed');
    await click('Retry same report');
    await expect(first.locator('tbody')).toContainText('P1, P3, P4, P6');
    const merged = attempts.slice(count + 1);
    expect(merged).toHaveLength(3);
    expect(merged[0].body).toEqual(merged[1].body);
    expect(merged[0].body).toEqual(merged[2].body);
    expect(readRoster(sql).absenceCalendar).toHaveLength(count);
    expect(sql.exec("SELECT * FROM suite_history WHERE action='Edit report'")).toHaveLength(1);
    expect(sql.exec('SELECT * FROM roster_report_receipts')).toHaveLength(count + 1);
    expect(errors).toEqual([]);
  } finally {
    clearTimeout(gateTimer);
    gate.resolve(false);
    await Promise.all(contexts.map(context => context.close()));
    db.close();
  }
});
