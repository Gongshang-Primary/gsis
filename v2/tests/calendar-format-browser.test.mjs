import { calendarView, openCalendarMenu } from './calendar-navigation.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { calendarFormatter, tagOptions } from '../public/calendar-format.js';
import { systemRules } from '../public/suite-calendar-policy.js';
import { apply, view } from '../server/suite-calendar.mjs';

test('Formatting honours priority by colour, date boundaries and inactive tags', () => {
  const fmt = calendarFormatter({
    ramadan: { start: '2027-02-08', end: '2027-03-09' },
    formatting: [
      { type: 'tag', value: 'ICT', active: false, fill: '#000000' },
      { type: 'title', value: 'workshop', active: true, text: '#333333' },
      { type: 'lane', value: 'Assembly', active: true, fill: '#888888', text: '#777777' },
      { type: 'tag', value: 'ict', active: true, fill: '#999999', border: '#101010' },
      { type: 'date', value: '2027-04-01|2027-04-02', active: true, fill: '#555555' },
      ...systemRules().filter((rule) => rule.type !== 'today'),
    ],
  });
  const event = { lane: 'Assembly', title: 'Workshop', tag: 'ICT' };
  const expected = {
    backgroundColor: '#888888',
    color: '#333333',
    borderColor: '#101010',
    boxShadow: 'inset 0 0 0 2px #101010',
  };
  assert.deepEqual(fmt.event({ style: {} }, event).style, expected);
  const style = (date, events) => fmt.day({ style: {} }, date, events).style;
  assert.deepEqual(style('2027-04-02', [event]), expected);
  assert.equal(style('2027-04-02').backgroundColor, '#555555');
  assert.equal(style('2027-04-01').backgroundColor, '#555555');
  assert.equal(style('2027-04-03').backgroundColor, '#DEDEDE');
  assert.equal(style('2027-03-09').backgroundColor, '#E9DDF5');
  assert.deepEqual(style('2027-03-10'), {});
  assert.equal(fmt.label(event), '[ICT] Workshop');
  const inactive = { glossary: [{ tag: 'ICT', meaning: 'Technology', active: false }] };
  assert.equal(tagOptions(inactive).length, 1);
  assert.equal(tagOptions(inactive, 'ICT').length, 2);
});

test('Calendar admin edits tags and rules, saves priority and publishes staff formatting', async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  let doc = { years: { 2027: { terms: [], lanes: ['Assembly'], laneSchedule: { Assembly: null }, events: [] } } };
  await page.exposeFunction('initial', (role) => view(doc, { role }));
  await page.exposeFunction('commit', (next) => {
    doc = apply(next, doc, { role: 'admin' });
    return view(doc, { role: 'admin' });
  });
  await page.route('https://format.test/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/')
      return route.fulfill({
        contentType: 'text/html',
        body: `
      <link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/table.css">
      <main></main><output></output>
      <script type="module">
        import {mount} from './suite-calendar.js';
        const role=location.search.slice(1)||'admin';
        const ctx={data:await window.initial(role),user:{role,email:'test@gsps.edu.sg'},
          status:msg=>document.querySelector('output').textContent=msg,
          save:async next=>{ctx.data=await window.commit(next)}};
        mount(document.querySelector('main'),ctx);
      </script>`,
      });
    return route.fulfill({
      contentType: path.endsWith('.js') ? 'text/javascript' : 'text/css',
      body: await readFile(new URL('../public' + path, import.meta.url)),
    });
  });
  await page.goto('https://format.test/');
  await page.evaluate(async () => {
    const { calendarFormatter } = await import('./calendar-format.js');
    const { today } = await import('./suite-calendar-ui.js');
    const todayMark = document.createElement('div');
    todayMark.id = 'today-indicator';
    document.body.append(calendarFormatter({}).day(todayMark, today()));
  });
  const outline = () =>
    page.locator('#today-indicator').evaluate((node) => getComputedStyle(node).outlineStyle);
  assert.equal(await outline(), 'solid');
  await page.emulateMedia({ media: 'print' });
  assert.equal(await outline(), 'none');
  await page.emulateMedia({ media: 'screen' });
  const btn = (name) => page.getByRole('button', { name, exact: true }).first();
  const click = (name) => btn(name).click();
  async function commit() {
    await click('Save');
    await page.getByText('No unsaved edits', { exact: true }).waitFor();
  }
  const dialog = page.locator('dialog[open]').last();
  const field = (label) => dialog.getByLabel(label, { exact: true });
  async function submit(name) {
    await dialog.getByRole('button', { name, exact: true }).click();
    await page.locator('dialog[open]').waitFor({ state: 'detached' });
  }
  await calendarView(page, 'Glossary');
  await click('Add Tag');
  await field('Tag').fill('[ICT]');
  await field('Meaning').fill('Technology');
  await submit('Apply Tag');
  assert.equal(doc.years[2027].glossary, undefined);
  await commit();
  assert.equal(doc.years[2027].glossary[0].tag, 'ICT');
  await click('Edit');
  assert.equal(await field('Tag').isEditable(), false);
  await field('Meaning').fill('Technology planning');
  await submit('Apply Tag');
  await page.setViewportSize({ width: 360, height: 760 });
  await calendarView(page, 'Conditional Formatting');
  const rules = page.locator('.cf-rule');
  const expected = [
    'Today',
    'PSLE',
    'Holiday (both School and Public)',
    'Celebrations',
    'Home-Based Learning',
    'Protect Time',
    'Weekend',
    'Ramadan',
  ];
  assert.deepEqual(await page.locator('.cf-rule-name strong').allTextContents(), expected);
  assert.equal(await page.locator('.cf-swatch').count(), 10);
  assert.equal(await rules.getByRole('button', { name: 'Edit', exact: true }).count(), expected.length);
  assert.equal(await rules.getByRole('button', { name: 'Delete', exact: true }).count(), expected.length);
  assert.match(await rules.nth(2).textContent(), /Tag \[hol\].*#FCCCFF/);
  for (const width of [320, 360, 768, 1200, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    assert.ok(await page.locator('.cf-panel').evaluate((node) => node.scrollWidth <= node.clientWidth));
  }
  await rules.first().getByRole('button', { name: 'Edit', exact: true }).click();
  assert.equal(await field('Match type').inputValue(), 'today');
  await field('Rule name').fill('Current day');
  await field('Fill hex').fill('#d9ffff');
  await field('Text hex').fill('#225588');
  await field('Border hex').fill('#bb3300');
  await submit('Apply Rule');
  await page.getByRole('checkbox', { name: 'Active PSLE' }).uncheck();
  await click('Move PSLE up');
  await click('Save Priority Order');
  await dialog.getByText(/other calendar changes for 2027/).waitFor();
  await submit('Save all changes');
  assert.equal(doc.years[2027].formatting[0].active, false);
  const modified = doc.years[2027].formatting[1];
  assert.equal(modified.name, 'Current day');
  assert.equal(modified.border, '#BB3300');
  const todayStyle = await page.evaluate(async (formatting) => {
    const { calendarFormatter } = await import('./calendar-format.js');
    const { today } = await import('./suite-calendar-ui.js');
    const node = calendarFormatter({ formatting }).day(document.createElement('div'), today());
    document.body.append(node);
    const style = getComputedStyle(node);
    const values = [style.backgroundColor, style.color, style.outlineColor];
    node.remove();
    return values;
  }, doc.years[2027].formatting);
  assert.deepEqual(todayStyle, ['rgb(217, 255, 255)', 'rgb(34, 85, 136)', 'rgb(187, 51, 0)']);
  await rules.nth(1).getByRole('button', { name: 'Delete', exact: true }).click();
  await submit('Delete');
  await commit();
  await page.reload();
  await calendarView(page, 'Conditional Formatting');
  assert.equal(await rules.count(), 7);
  assert.equal(await rules.getByText('Current day').count(), 0);
  await page.setViewportSize({ width: 360, height: 760 });
  await click('Add Rule');
  assert.equal(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth), true);
  await field('Fill hex').fill('#3388AB');
  await field('Rule name').fill('Technology');
  await submit('Apply Rule');
  await click('Add Rule');
  await field('Match type').selectOption('lane');
  await field('Fill hex').fill('#AB3344');
  await field('Rule name').fill('Lane colour');
  await submit('Apply Rule');
  await page.setViewportSize({ width: 1200, height: 900 });
  await click('Edit');
  await field('Text hex').fill('#ffffff');
  await submit('Apply Rule');
  await commit();
  assert.equal(doc.years[2027].formatting[0].text, '#FFFFFF');
  await click('Move Technology up');
  assert.equal(doc.years[2027].formatting[0].type, 'lane');
  await click('Reset order');
  const handles = page.locator('.cf-handle');
  await handles.nth(1).dragTo(handles.nth(0));
  await click('Save Priority Order');
  await page.getByText('No unsaved edits', { exact: true }).waitFor();
  assert.equal(doc.years[2027].formatting[0].type, 'tag');
  await page.locator('.cf-rule').first().getByText('Technology', { exact: true }).waitFor();
  await click('Ramadan dates');
  await field('Start date').fill('2027-02-08');
  await field('End date').fill('2027-03-09');
  await submit('Apply changes');
  await commit();
  assert.equal(doc.years[2027].formatting[0].type, 'tag');
  assert.equal(doc.years[2027].ramadan.end, '2027-03-09');
  await calendarView(page, 'Glossary');
  await click('Delete');
  await dialog.getByRole('button', { name: 'Delete' }).click();
  await dialog.getByText(/tag is in use/).waitFor();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await calendarView(page, 'Events');
  await click('Add event');
  await field('Keep hidden from general staff? Usually used for tentative planning.').uncheck();
  await field('Event name').fill('Staff workshop');
  await field('Tag').selectOption('ICT');
  await submit('Apply changes');
  await commit();
  assert.equal(doc.years[2027].events[0].tag, 'ICT');
  const card = page.locator('.cal-event').first();
  assert.match(await card.textContent(), /\[ICT\] Staff workshop/);
  assert.equal(await card.evaluate((node) => getComputedStyle(node).backgroundColor), 'rgb(51, 136, 171)');
  await click('Publish');
  await submit('Show to teachers');
  await page.goto('https://format.test/?user');
  await calendarView(page, 'Weekly view');
  assert.equal(await card.evaluate((node) => getComputedStyle(node).backgroundColor), 'rgb(51, 136, 171)');
  await calendarView(page, 'Glossary');
  assert.match(await page.locator('tbody').innerText(), /Technology/);
  assert.equal(await btn('Add Tag').count(), 0);
  await openCalendarMenu(page);
  assert.equal(await btn('Conditional Formatting').count(), 0);
  assert.deepEqual(errors, []);
});
