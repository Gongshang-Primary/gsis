import { reloadWorkingPlan } from './reload-working-plan.js';
import { positions } from '../public/room-positions.js';
import { test, expect } from '@playwright/test';
import ExcelJS from 'exceljs';
import { randomUUID } from 'node:crypto';
const button = (page, name) => page.getByRole('button', { name, exact: true });
async function create(page) {
  const name = 'Venue ' + randomUUID().slice(0, 6);
  await page.goto('/deploy');
  await button(page, 'New plan').click();
  await page.getByLabel('Plan name').fill(name);
  await button(page, 'Create').click();
  await expect(page.locator('#plan')).toHaveText(name);
  return name;
}
async function visit(page, item) {
  await button(page, 'Menu').click();
  for (const name of ['Settings', 'Program', ...(item === 'PAL' ? [] : ['Venues'])]) {
    const summary = page.locator('nav summary').getByText(name, { exact: true });
    if (!(await summary.evaluate((el) => el.parentElement.open))) await summary.click();
  }
  await button(page, item).click();
  await expect(page.locator('h1')).toHaveText(item);
}
async function download(page, label) {
  const event = page.waitForEvent('download');
  await button(page, label).click();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(await (await event).path());
  return workbook.worksheets[0];
}
test('venue grid validates duplicate units, restores drafts, and exports all 143 units', async ({ page }) => {
  await create(page);
  await visit(page, 'List');
  await expect(page.locator('tbody tr')).toHaveCount(143);
  const unit = page.getByLabel('Unit number for row 1', { exact: true });
  await unit.fill('a1-24a');
  await expect(button(page, 'Save changes')).toBeDisabled();
  await expect(page.locator('td[aria-invalid=true]')).toHaveCount(2);
  await expect(page.locator('#drafts')).toContainText('Venues');
  await reloadWorkingPlan(page);
  await visit(page, 'List');
  await button(page, 'Restore').click();
  await expect(unit).toHaveValue('a1-24a');
  await unit.fill('A1-24');
  const name = page.getByLabel('Venue name for row 1', { exact: true });
  await name.fill('Campus office');
  await button(page, 'Save changes').click();
  await expect(page.locator('#dirty')).toBeHidden();
  await reloadWorkingPlan(page);
  await visit(page, 'List');
  await expect(name).toHaveValue('Campus office');
  await button(page, 'Export Excel').click();
  const tab = await download(page, 'Export All');
  expect(tab.rowCount).toBe(144);
  expect(tab.getCell('B2').value).toBe('Campus office');
  expect(tab.getCell('H1').value).toBe('Notes');
});
test('layout shows selected plan, fits, prints as SVG and exports only mapped units to PDF and Excel', async ({
  page,
}, info) => {
  const name = await create(page);
  await visit(page, 'Layout');
  const svg = page.locator('.layout-viewport svg').first();
  await expect(svg).toBeVisible();
  await expect(svg.locator('[data-unit]')).toHaveCount(130);
  await expect(svg).toContainText(name);
  const register = page.locator('.layout-register');
  await expect(register).toContainText('A1-28');
  await expect(svg).not.toContainText('unique map boundary');
  await expect(register).toContainText('K2-01');
  await expect(svg).not.toContainText('K2-01');
  await expect(svg).toContainText('E4-12');
  await expect(svg).not.toContainText('3LSM');
  await expect(svg).not.toContainText('3ML2');
  await expect(svg.locator('[data-unit="F4-13"]')).not.toContainText('2C');
  const width = (await svg.boundingBox()).width;
  await button(page, '+').click();
  expect((await svg.boundingBox()).width).toBeCloseTo(width * 1.25, 0);
  await button(page, 'Fit').click();
  expect((await svg.boundingBox()).width).toBe(width);
  await page.evaluate(() => (window.print = () => (window.printRequested = true)));
  await button(page, 'Print / Save PDF').click();
  expect(await page.evaluate(() => window.printRequested)).toBe(true);
  await page.emulateMedia({ media: 'print' });
  await expect(register).toBeHidden();
  await expect(svg).toBeVisible();
  await page.pdf({ path: info.outputPath('layout.pdf'), preferCSSPageSize: true, printBackground: true });
  await page.emulateMedia({ media: 'screen' });
  await expect(register).toBeVisible();
  const tab = await download(page, 'Export Excel');
  expect(tab.getCell('A1').text).toContain(name);
  const text = [];
  tab.eachRow((row) =>
    row.eachCell((c) => {
      if (c.type !== ExcelJS.ValueType.Merge) text.push(c.text);
    }),
  );
  const p = (await (await page.request.get('/deploy/api/state')).json()).plans.find((p) => p.name === name);
  expect(text.join(' ')).not.toContain('unique map boundary');
  const mapped = new Set(positions.map((p) => p.id));
  for (const venue of p.venues)
    expect(
      text.some((t) => t.split('\n').includes(venue.unit)),
      venue.unit,
    ).toBe(mapped.has(venue.unit));
});
test('PAL persists for Administrators and is read only for Power users', async ({ page }) => {
  await create(page);
  await visit(page, 'PAL');
  const toggle = page.getByRole('switch');
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  await expect(page.locator('#history')).toContainText('PAL form teachers enabled');
  await reloadWorkingPlan(page);
  await visit(page, 'PAL');
  await expect(toggle).toBeChecked();
  await page.context().addCookies([{ name: 'gsis_local_role', value: 'kp', url: page.url() }]);
  await create(page);
  await visit(page, 'PAL');
  await expect(toggle).toBeDisabled();
});
test('3D uses same origin protected viewport', async ({ page }) => {
  // Allow the same software rendering budget as campus-viewer.spec.js.
  // Keep the startup deadline and check both desktop and phone geometry.
  test.setTimeout(60_000);
  await create(page);
  await visit(page, '3D');
  await expect(page.frameLocator('.campus-viewer').locator('#canvas')).toBeVisible();
  await expect(page.locator('#history')).toContainText('3D campus loaded', { timeout: 20000 });
  for (const width of [1096, 375]) {
    await page.setViewportSize({ width, height: 640 });
    // Read both dimensions in the same layout. A software graphics pass
    // between separate browser calls can otherwise measure two frames.
    const size = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth,
      bottom: document.querySelector('iframe.campus-viewer').getBoundingClientRect().bottom,
    }));
    expect(size).toEqual({ width, bottom: 640 });
  }
});

test('two planners see only locks until a save and merge venue fields by Plan and row', async ({
  page,
  browser,
  baseURL,
}) => {
  const name = await create(page);
  await visit(page, 'List');
  const second = await browser.newContext({ baseURL });
  try {
    await second.addCookies([{ url: baseURL, name: 'gsis_local_role', value: 'kp' }]);
    const kp = await second.newPage();
    await kp.goto('/deploy');
    await button(kp.locator('tbody tr').filter({ hasText: name }), 'Load').click();
    await visit(kp, 'List');
    const cell = (where, key) => where.getByLabel(key + ' for row 1', { exact: true });
    await cell(page, 'Capacity').fill('25');
    await expect(cell(kp, 'Capacity')).toBeDisabled();
    await expect(cell(kp, 'Capacity')).toHaveValue('');
    await expect(kp.locator('td[data-editor="Admin"]')).toHaveCount(1);
    await cell(page, 'Capacity').blur();
    await expect(cell(kp, 'Capacity')).toBeEditable();
    await cell(kp, 'Notes').fill('Shared note');
    await button(kp, 'Save changes').click();
    await expect(cell(page, 'Notes')).toHaveValue('Shared note');
    await expect(cell(page, 'Capacity')).toHaveValue('25');
    await button(page, 'Save changes').click();
    await expect(cell(kp, 'Capacity')).toHaveValue('25');
    await expect(cell(kp, 'Notes')).toHaveValue('Shared note');
  } finally {
    await second.close();
  }
});

test('reordered Excel preserves venue identity and validates before staging', async ({ page }) => {
  await create(page);
  await visit(page, 'List');
  await button(page, 'Export Excel').click();
  const tab = await download(page, 'Export All');
  const first = tab.getRow(2).values;
  tab.getRow(2).values = tab.getRow(3).values;
  tab.getRow(3).values = first;
  const upload = async () => {
    await button(page, 'Import Excel').click();
    await page.getByLabel('Workbook (.xlsx)', { exact: true }).setInputFiles({
      name: 'Venues.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: Buffer.from(await tab.workbook.xlsx.writeBuffer()),
    });
  };
  tab.getCell('F3').value = 'many';
  await upload();
  await expect(page.locator('dialog[open] [role=alert]')).toContainText('whole number');
  await button(page, 'Close').click();
  await expect(page.locator('#dirty')).toBeHidden();
  tab.getCell('F3').value = 15;
  await upload();
  await expect(page.locator('dialog .preview tr').nth(1).locator('td').first()).toHaveText('A1-24');
  await button(page, 'Apply to draft').click();
  await expect(page.getByLabel('Capacity for row 1', { exact: true })).toHaveValue('15');
  await expect(page.getByLabel('Capacity for row 2', { exact: true })).toHaveValue('');
  await expect(page.locator('#dirty')).toBeVisible();
  await button(page, 'Save changes').click();
  await expect(page.locator('#dirty')).toBeHidden();
});

test('layout and workbook project IP from the loaded Plan only', async ({ page }) => {
  const name = await create(page);
  await page.route('**/deploy/api/state', async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    const plan = data.plans.find((p) => p.name === name);
    const room = plan.venues.find((v) => v.unit === 'E4-12');
    plan.ip = { venues: { [room.id]: { form: '1K', groups: ['1ML3', '1ML3 CCE'], level: 1 } } };
    await route.fulfill({ response, json: data });
  });
  await reloadWorkingPlan(page);
  await visit(page, 'Layout');
  const room = page.locator('[data-unit="E4-12"]');
  await expect(room.locator('text')).toHaveText(['1K', '1ML3', '1ML3 CCE', 'E4-12']);
  await expect(room.locator('rect').first()).toHaveAttribute('fill', '#ffffe2');
  const tab = await download(page, 'Export Excel');
  expect(tab.getCell('G4').text).toBe('1K\n1ML3\n1ML3 CCE\nE4-12');
});

test('3D startup failure offers the 2D layout for the same plan', async ({ page, baseURL }) => {
  expect(new URL(baseURL).hostname).toBe('127.0.0.1');
  const name = await create(page);
  await page.route('**/deploy/landmark', (route) => route.fulfill({
    contentType: 'text/html',
    body: '<canvas id="canvas"></canvas><div id="error">No graphics</div>',
  }));
  await visit(page, '3D');
  await button(page, 'Open 2D layout').click();
  await expect(page.locator('#history')).toContainText('Layout loaded');
  await expect(page.locator('#plan')).toHaveText(name);
  await expect(page.locator('.campus-viewer')).toHaveCount(0);
});
for(const keep of [true,false]) test('Same venue field needs review before '+(keep?'keeping the draft':'using the saved value'),async({page,browser,baseURL})=>{
  const name=await create(page);
  await visit(page,'List');
  const second=await browser.newContext({baseURL});
  try {
    await second.addCookies([{url:baseURL,name:'gsis_local_role',value:'kp'}]);
    const kp=await second.newPage();
    await kp.goto('/deploy');
    await button(kp.locator('tbody tr').filter({hasText:name}),'Load').click();
    await visit(kp,'List');
    const cell=(where,key)=>where.getByLabel(key+' for row 1',{exact:true});
    await cell(page,'Capacity').fill('25');
    await cell(page,'Notes').fill('No food');
    await cell(page,'Notes').blur();
    await expect(cell(kp,'Capacity')).toBeEditable();
    await cell(kp,'Capacity').fill('40');
    await button(kp,'Save changes').click();
    const review=page.getByRole('region',{name:'Review room changes'});
    await expect(review).toContainText('Saved · 40');
    await expect(review).toContainText('Mine · 25');
    await expect(button(page,'Save changes')).toBeDisabled();
    if(!keep) {
      await reloadWorkingPlan(page);
      await visit(page,'List');
      await button(page,'Restore').click();
      await expect(review).toContainText('Saved · 40');
    }
    await button(review,keep?'Keep mine':'Use saved').click();
    await expect(review).toHaveCount(0);
    await expect(cell(page,'Capacity')).toHaveValue(keep?'25':'40');
    await button(page,'Save changes').click();
    await expect(cell(kp,'Notes')).toHaveValue('No food');
    await expect(cell(kp,'Capacity')).toHaveValue(keep?'25':'40');
  } finally {await second.close();}
});
