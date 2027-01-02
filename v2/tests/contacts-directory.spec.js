import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';

const button = (page, name) => page.getByRole('button', { name, exact: true });

// Exercise both asset paths without resolving a school domain or loading staff data.
async function openDirectory(page, prefix, width, multiple = false) {
  const publicFile = (name) => fileURLToPath(new URL('../public/' + name, import.meta.url));
  await page.setViewportSize({ width, height: 760 });
  await page.route('https://directory.test/**', (route) => {
    const name = new URL(route.request().url()).pathname.slice(prefix.length);
    if (!name) return route.fulfill({ path: publicFile('contacts.html') });
    if (name === 'contacts.js') return route.fulfill({ contentType: 'text/javascript', body: '' });
    return route.fulfill({ path: publicFile(name) });
  });
  await page.goto('https://directory.test' + prefix);
  await page.evaluate(async (multiple) => {
    const { renderDirectory } = await import('./contacts-directory.js');
    const state = {
      user: { email: 'reader@gsps.edu.sg', role: 'user' },
      deploymentPending: true,
      people: [
        {
          id: 'secret1',
          name: 'Alpha',
          active: 'Y',
          groups: ['SL', 'SC'],
          emails: { gsps: 'alpha@example.test' },
          mobile: '88880001',
        },
        {
          id: 'secret2',
          name: 'Beta',
          active: 'Y',
          groups: ['SC'],
          emails: { gsps: 'beta@example.test' },
          mobile: '88880002',
          statutoryName: 'Test Name',
        },
        ...(location.pathname === '/temp/' ? [{ id: 'secret3', name: 'Old contact', active: 'N' }] : []),
      ],
      ...(location.pathname === '/contacts/' ? {
        inactivePeople: [{ id: 'secret3', name: 'Old contact', active: 'N', status: 'Inactive', role: 'HOD' }],
      } : {}),
    };
    if (multiple) {
      const keys = ['dept', 'comm', 'cca', 'plt', 'events', 'duties'];
      const groups = [{ id: 'a', name: 'Arts, Culture' }, { id: 'b', name: 'Music' }];
      state.organisations = Object.fromEntries(keys.map((k) => [k, groups]));
      Object.assign(state.people[0], {
        role: 'SH; TL',
        employment: 'EO, FT',
        subject: 'PE, MTL',
        memberships: Object.fromEntries(keys.map((k) => [k, ['a', 'b']])),
      });
    }
    const show = () => renderDirectory(document.querySelector('#page'), state, { status: () => {} });
    window.dispose = show();
    window.deploymentReady = (subjects = false, publishedClasses, fourth = '4Rs') => {
      state.deploymentPending = false;
      state.deploymentAvailable = true;
      state.people[0].teachingAssignments = [
        { subject: 'EL', level: 1, groupName: '1C' },
        { subject: 'FT', level: 1, groupName: '1B' },
        { subject: 'Sci', level: 2 },
      ];
      state.people[0].formTeacher = multiple ? '1B, 1C' : '1B';
      state.people[0].ftLevels = ['P1'];
      state.people[1].teachingAssignments = [
        { subject: 'Sci', level: 1 },
        { subject: 'FT', level: 1, groupName: '1A' },
      ];
      state.people[1].formTeacher = '1A';
      state.people[1].ftLevels = ['P1'];
      if (subjects) {
        state.subjectHeaders = ['FT', 'SS', 'EL', 'Sci', 'Art'];
        state.publishedClasses=publishedClasses;
        state.people[0].teachingAssignments.push(
          { subject: 'SS', level: 4, groupName: fourth },
          { subject: 'EL', level: 3, groupName: '3P' },
        );
        state.people[1].teachingAssignments.push(
          { subject: 'SS', level: 3, groupName: '3P' },
          { subject: 'EL', level: 4, groupName: fourth },
        );
        if (subjects === 'compound') {
          state.subjectHeaders.push('CCE EL', 'CCE');
          state.people[0].teachingAssignments.push({ subject: 'CCE EL', level: 4, groupName: fourth });
          state.people[1].teachingAssignments.push({ subject: 'CCE', level: 4, groupName: fourth });
        }
        state.people.push({
          id: 'third', name: 'Gamma', active: 'Y', teachingAssignments: [
            { subject: 'SS', level: 3, groupName: 'Blue', classNames: ['3P'] },
            { subject: 'SS', level: 4, groupName: 'Blue', classNames: [fourth, fourth] },
          ],
        });
        if (location.pathname === '/contacts/') window.dispose();
      }
      window.dispose = show();
    };
  }, multiple);
}
test('search keeps the visible grid, hidden subject filters and sort order', async ({ page }) => {
  await openDirectory(page, '/contacts/', 360);
  await page.evaluate(() => window.deploymentReady(true));
  const grid = page.locator('.sheet-grid');
  const rows = grid.locator('tbody tr:visible');
  const names = rows.locator('.directory-name');
  const search = page.getByRole('searchbox', { name: 'Search contacts' });
  await expect(grid.locator('td[data-field="classes:SS"]')).toHaveCount(0);
  await button(page, 'Tools').click();
  await button(page, 'Columns').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('SS', { exact: true }).check();
  await button(dialog, 'Apply').click();
  await button(page, 'Filter SS').click();
  await button(dialog, 'Clear').click();
  await dialog.getByLabel('3P', { exact: true }).check();
  await button(dialog, 'OK').click();
  await button(page, 'Filter SS (filtered)').click();
  await button(dialog, 'Hide column').click();
  await button(page, 'Filter TTb Name').click();
  await button(dialog, 'Sort Z to A').click();
  await expect(names).toHaveText(['Gamma', 'Beta']);
  await grid.evaluate((grid) => {
    window.moves = 0;
    new MutationObserver((changes) => { window.moves += changes.length; })
      .observe(grid, { childList: true, subtree: true });
  });
  await search.fill('4Rs SS');
  await expect(names).toHaveText(['Gamma']);
  await search.fill('4Q SS');
  await expect(rows).toHaveCount(0);
  await expect(button(page, 'Copy shown TTb Name')).toBeDisabled();
  await search.clear();
  await expect(search).toBeFocused();
  await expect(names).toHaveText(['Gamma', 'Beta']);
  await expect(button(page, 'Copy shown TTb Name')).toBeEnabled();
  expect(await page.evaluate(() => window.moves)).toBe(0);
  await button(page, 'Clear filters').click();
  await expect(names).toHaveText(['Gamma', 'Beta', 'Alpha']);
});

test('SS shows only its classes, with exact class filters, phone search and visible export', async ({ page }) => {
  await openDirectory(page, '/contacts/', 360);
  await page.evaluate(() => window.deploymentReady(true));
  const dialog = page.getByRole('dialog');
  await button(page, 'Tools').click();
  await button(page, 'Columns').click();
  for (const label of ['SS', 'EL', 'FT', 'Art', 'Science', 'Subjects'])
    await expect(dialog.getByLabel(label, { exact: true })).toHaveCount(1);
  await dialog.getByLabel('SS', { exact: true }).check();
  await button(dialog, 'Apply').click();
  const rows = page.locator('.sheet-grid tbody tr:visible');
  const ss = rows.locator('[data-field="classes:SS"]');
  await expect(ss).toHaveText(['4Rs', '3P', '3P, 4Rs']);
  const search = page.getByRole('searchbox', { name: 'Search contacts' });
  for (const [query, name] of [['4Rs SS', 'Alpha'], ['3p ss', 'Beta'], ['SS 3P', 'Beta']]) {
    await search.fill(query);
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toContainText(name);
    await expect(rows.last()).toContainText('Gamma');
  }
  await search.clear();
  await button(page, 'Filter SS').click();
  await expect(dialog.locator('.sheet-values label')).toHaveText(['3P', '4Rs']);
  await button(dialog, 'Clear').click();
  await dialog.getByLabel('4Rs', { exact: true }).check();
  await button(dialog, 'OK').click();
  await expect(ss).toHaveText(['4Rs', '3P, 4Rs']);
  await button(page, 'Clear filters').click();
  await button(page, '+ Add filter').click();
  await button(dialog, 'SS').click();
  for (const label of ['4Rs', '3P']) await dialog.getByLabel(label, { exact: true }).check();
  await expect(button(dialog, 'Show 3 contacts')).toBeEnabled();
  await button(dialog, 'Match ALL').click();
  await button(dialog, 'Show 1 contact').click();
  await expect(rows).toContainText('Gamma');
  await page.setViewportSize({ width: 1220, height: 780 });
  await expect(ss).toBeVisible();
  await button(page, 'Export Excel').click();
  const download = page.waitForEvent('download');
  await button(page, 'Export Visible').click();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(await (await download).path());
  const tab = workbook.worksheets[0];
  expect(tab.rowCount).toBe(2);
  expect(tab.getRow(2).getCell(tab.getRow(1).values.indexOf('SS')).value).toBe('3P, 4Rs');
});

test('Both subject menus distinguish an empty published class from an unknown code on a phone', async ({ page }) => {
  await openDirectory(page, '/contacts/', 320);
  await page.evaluate(() => window.deploymentReady(true,['3P','4Rp','4R','4D'],'4Rp'));
  const dialog=page.getByRole('dialog');
  await button(page,'Tools').click();
  await button(page,'Columns').click();
  await dialog.getByLabel('SS',{exact:true}).check();
  await button(dialog,'Apply').click();
  const rows=page.locator('.sheet-grid tbody tr:visible');
  const search=page.getByRole('searchbox',{name:'Search contacts'});
  for (const query of ['SS 4Rp','4Rp ss']) {
    await search.fill(query);
    await expect(rows).toHaveCount(2);
  }
  for(const query of ['SS 4R','4R ss']) {
    await search.fill(query);
    await expect(rows).toHaveCount(0);
    await expect(page.locator('.directory .empty')).toContainText('0 contacts for 4R SS');
  }
  const missing='4Rs is missing from the published plan. P4 classes include 4D, 4R, 4Rp.';
  await search.fill('4Rs SS');
  await expect(page.getByText(missing,{exact:true})).toBeVisible();
  await search.clear();
  await button(page,'Filter SS').click();
  await dialog.getByLabel('Search values').fill('4Rs');
  await expect(dialog).toContainText(missing);
  await dialog.getByLabel('Search values').fill('4D');
  await expect(dialog).toContainText('0 contacts for 4D SS');
  await button(dialog,'OK').click();
  await expect(rows).toHaveCount(3);
  await button(page,'+ Add filter').click();
  await button(dialog,'SS').click();
  await dialog.getByPlaceholder('Find a value').fill('4Rs');
  await expect(dialog).toContainText(missing);
  await dialog.getByPlaceholder('Find a value').fill('4D');
  await expect(dialog).toContainText('0 contacts for 4D SS');
  await dialog.getByPlaceholder('Find a value').clear();
  await dialog.getByRole('checkbox',{name:'3P',exact:true}).check();
  await button(dialog,'Show 2 contacts').click();
  await expect(rows.locator('[data-field="classes:SS"]')).toHaveText(['3P','3P, 4Rp']);
});

test('CCE EL has its own classes and accepts only an exact class in either search order', async ({ page }) => {
  await openDirectory(page, '/contacts/', 360);
  await page.evaluate(() => window.deploymentReady('compound', ['3P', '4Rp', '4R'], '4Rp'));
  const dialog = page.getByRole('dialog');
  await button(page, 'Tools').click();
  await button(page, 'Columns').click();
  await dialog.getByLabel('CCE EL', { exact: true }).check();
  await button(dialog, 'Apply').click();
  const rows = page.locator('.sheet-grid tbody tr:visible');
  const search = page.getByRole('searchbox', { name: 'Search contacts' });
  for (const query of ['CCE EL 4R', '4R CCE EL']) {
    await search.fill(query);
    await expect(rows).toHaveCount(0);
    await expect(page.locator('.directory .empty')).toContainText('0 contacts for 4R CCE EL');
  }
  for (const query of ['4Rp CCE EL', 'cce   el  4rp']) {
    await search.fill(query);
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText('Alpha');
    await expect(rows.locator('[data-field="classes:CCE EL"]')).toHaveText('4Rp');
  }
  for (const query of ['4Rp CCE', 'EL 4Rp']) {
    await search.fill(query);
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText('Beta');
  }
});

test('Columns offers late subject headers without losing pending choices', async ({ page }) => {
  await openDirectory(page, '/temp/', 320);
  await button(page, 'Tools').click();
  await button(page, 'Columns').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Subjects', { exact: true }).check();
  await page.evaluate(() => window.deploymentReady(true));
  await expect(dialog.getByLabel('Subjects', { exact: true })).toBeChecked();
  await dialog.getByLabel('SS', { exact: true }).check();
  await button(dialog, 'Apply').click();
  await expect(page.locator('tbody tr:visible [data-field="classes:SS"]')).toHaveText(['4Rs', '3P']);
});

test('ordinary Contacts users can opt in to find inactive staff without contact actions', async ({ page }) => {
  await openDirectory(page, '/contacts/', 1200);
  const toggle = page.getByLabel('Show inactive staff');
  const row = page.getByRole('button', { name: /Old contact/ });
  await expect(toggle).not.toBeChecked();
  await page.getByRole('searchbox', { name: 'Search contacts' }).fill('Old cont');
  await expect(row).toHaveCount(0);
  await toggle.check();
  await expect(row).toContainText('Inactive');
  await row.click();
  const dialog = page.getByRole('dialog', { name: 'Old contact' });
  await expect(dialog).toContainText('HOD');
  await expect(dialog.locator('a, input, textarea')).toHaveCount(0);
  await expect(button(dialog, 'Add contact')).toHaveCount(0);
  await button(dialog, 'Close').click();
  await toggle.uncheck();
  await expect(row).toHaveCount(0);
});

test('phone filters stay open during teaching refresh and match one assignment across fields', async ({
  page,
}) => {
  await openDirectory(page, '/temp/', 320);
  const rows = page.locator('.sheet-grid tbody tr:visible');
  await expect(rows).toHaveCount(2);
  expect(await page.locator('.sheet-scroll').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBeTruthy();
  const search = page.getByRole('searchbox', { name: 'Search contacts' });
  await search.fill('888800');
  await button(page, '+ Add filter').click();
  await button(page, 'Groups').click();
  const find = page.getByRole('searchbox', { name: 'Find a value' });
  await find.fill('SC');
  await page.evaluate(() => window.deploymentReady());
  await expect(find).toBeFocused();
  await expect(find).toHaveValue('SC');
  const dialog = page.getByRole('dialog');
  await button(dialog, '+ Add filter').click();
  await button(dialog, 'Levels').click();
  await page.getByLabel('P1', { exact: true }).check();
  await button(dialog, '+ Add filter').click();
  await button(dialog, 'Subjects').click();
  await page.getByLabel('Science', { exact: true }).check();
  await button(page, 'Show 1 contact').click();
  await expect(search).toHaveValue('888800');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Beta');
  await expect(rows).toContainText('1A');
  await button(page, 'Beta').click();
  await expect(page.getByRole('link', { name: 'Call' })).toHaveAttribute('href', 'tel:+6588880002');
  const download = page.waitForEvent('download');
  await button(page, 'Add contact').click();
  const text = await readFile(await (await download).path(), 'utf8');
  expect(text).toContain('N:Test Name;Beta;;GSPS;');
  expect(text).not.toMatch(/secret2|Science|Alpha/);
  await button(page, 'Clear filters').click();
  await page.getByLabel('Show inactive staff').check();
  await expect(rows).toHaveCount(3);
  await page.evaluate(() => window.dispose());
  await expect(page.getByText('Download contact file')).toHaveCount(0);
});
test('directory sheet filters stay private and visible export uses only selected contacts and columns', async ({
  page,
}) => {
  await openDirectory(page, '/contacts/', 1220);
  await page.evaluate(() => window.deploymentReady());
  await button(page, 'Filter TTb Name').click();
  await page.getByLabel('Alpha', { exact: true }).uncheck();
  await button(page, 'OK').click();
  await expect(page.locator('.sheet-grid tbody tr:visible')).toHaveCount(1);
  expect(await page.evaluate(() => localStorage.length)).toBe(0);
  await button(page, 'Export Excel').click();
  const download = page.waitForEvent('download');
  await button(page, 'Export Visible').click();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(await (await download).path());
  const tab = workbook.worksheets[0];
  expect(tab.rowCount).toBe(2);
  expect(tab.getRow(2).values.slice(1)).toEqual(['Beta', 'beta@example.test', '', '8888 0002', '1A']);
});

for (const [prefix, width] of [
  ['/temp/', 320],
  ['/contacts/', 1200],
]) {
  test('editable pills and ANY or ALL keep teaching filters paired at ' + width, async ({ page }) => {
    await openDirectory(page, prefix, width);
    await page.evaluate(() => window.deploymentReady());
    const dialog = page.getByRole('dialog');
    const pick = async (name) => {
      await button((await dialog.isVisible()) ? dialog : page, '+ Add filter').click();
      await button(dialog, name).click();
    };
    const tick = (value) => dialog.getByLabel(value, { exact: true }).check();
    await pick('Subjects');
    await tick('Science');
    await tick('EL');
    await expect(button(dialog, 'Show 2 contacts')).toBeEnabled();
    await button(dialog, 'Match ALL').click();
    await expect(button(dialog, 'Show 1 contact')).toBeEnabled();
    await pick('Levels');
    await tick('P1');
    await expect(button(dialog, 'Show 0 contacts')).toBeVisible();
    await tick('P2');
    await button(dialog, 'Show 1 contact').click();
    await expect(page.locator('tbody tr:visible')).toContainText('Alpha');
    await button(page, 'Edit Levels').click();
    await button(dialog, 'Match ALL').click();
    await expect(button(dialog, 'Show 0 contacts')).toBeVisible();
    await button(dialog, 'Close').click();
    await expect(page.locator('tbody tr:visible')).toHaveCount(1);
    await button(page, 'Remove Levels').click();
    await button(page, 'Edit Subjects').click();
    await expect(button(dialog, 'Match ALL')).toHaveAttribute('aria-pressed', 'true');
    await button(dialog, 'Match ANY').click();
    await pick('Groups');
    await tick('SL');
    await tick('SC');
    await button(dialog, 'Match ALL').click();
    await expect(button(dialog, 'Show 1 contact')).toBeEnabled();
    expect(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth)).toBeTruthy();
    await button(dialog, 'Show 1 contact').click();
    await button(page, 'Remove Groups').click();
    await expect(page.locator('tbody tr:visible')).toHaveCount(2);
    await button(page, 'Clear filters').click();
    await expect(page.locator('.directory-chips button:visible')).toHaveCount(0);
  });
}
test('live preview includes sheet filters', async ({ page }) => {
  await openDirectory(page, '/contacts/', 1220);
  await button(page, 'Filter TTb Name').click();
  await page.getByLabel('Alpha', { exact: true }).uncheck();
  await button(page, 'OK').click();
  await button(page, '+ Add filter').click();
  await button(page, 'Groups').click();
  await page.getByLabel('SL', { exact: true }).check();
  await expect(button(page, 'Show 0 contacts')).toBeVisible();
});

for (const [prefix, width] of [
  ['/temp/', 360],
  ['/contacts/', 1200],
]) {
  test('FT offers specific form classes and whole levels at ' + width, async ({ page }) => {
    await openDirectory(page, prefix, width);
    await page.evaluate(() => window.deploymentReady());
    const dialog = page.getByRole('dialog');
    const rows = page.locator('tbody tr:visible');
    const option = (name) => dialog.getByRole('checkbox', { name, exact: true });
    await button(page, '+ Add filter').click();
    await button(dialog, 'FT').click();
    await expect(option('1A')).toHaveCount(1);
    await expect(option('1B')).toBeVisible();
    await expect(option('1C')).toHaveCount(0);
    await option('1B').check();
    await button(dialog, 'Show 1 contact').click();
    await expect(rows).toContainText('Alpha');
    await button(page, 'Edit FT').click();
    const find = dialog.getByRole('searchbox');
    await find.fill('1a');
    await expect(option('1B')).toHaveCount(0);
    await option('1A').check();
    await button(dialog, 'Show 2 contacts').click();
    await button(page, 'Edit FT').click();
    await button(dialog, 'Match ALL').click();
    await expect(button(dialog, 'Show 0 contacts')).toBeVisible();
    await option('1B').uncheck();
    await option('All P1').check();
    await expect(option('1A')).not.toBeChecked();
    await expect(button(dialog, 'Show 2 contacts')).toBeVisible();
    await option('1A').check();
    await expect(option('All P1')).not.toBeChecked();
    await button(dialog, 'Show 1 contact').click();
    await expect(rows).toContainText('Beta');
    await button(page, 'Edit FT').click();
    await option('1A').uncheck();
    await button(dialog, 'Show 2 contacts').click();
    await expect(rows).toHaveCount(2);
  });
}

test('clipboard buttons copy only shown values in displayed order', async ({ page }) => {
  await openDirectory(page, '/contacts/', 1220);
  await page.evaluate(() => {
    window.copies = [];
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (text) => window.copies.push(text) },
    });
  });
  const name = button(page, 'Copy shown TTb Name');
  await expect(page.locator('th[data-field="add"] .column-copy, th.sheet-folded .column-copy')).toHaveCount(0);
  await expect(button(page, 'Copy shown FT')).toBeDisabled();
  await page.evaluate(() => window.deploymentReady());
  await button(page, 'Filter TTb Name').click();
  await button(page, 'Sort Z to A').click();
  await name.press('Enter');
  await button(page, 'Filter Mobile').click();
  await page.getByLabel('8888 0001', { exact: true }).uncheck();
  await button(page, 'OK').click();
  await button(page, 'Copy shown GSPS Email').click();
  await button(page, 'Copy shown FT').click();
  const search = page.getByRole('searchbox', { name: 'Search contacts' });
  await search.fill('Alpha');
  await expect(name).toBeDisabled();
  await button(page, 'Clear filters').click();
  await search.fill('Alpha');
  await name.click();
  expect(await page.evaluate(() => window.copies)).toEqual(['Beta\nAlpha', 'beta@example.test', '1A', 'Alpha']);
});

test('Groups filters by individual membership and exports complete memberships', async ({ page }) => {
  await openDirectory(page, '/contacts/', 1220);
  await button(page, 'Columns').click();
  for (const name of ['Groups', 'Specialist']) await page.getByLabel(name, { exact: true }).check();
  await button(page, 'Apply').click();
  await button(page, 'Filter Groups').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('.sheet-values label')).toHaveText(['SC', 'SL']);
  await button(dialog, 'Clear').click();
  await dialog.getByLabel('SL', { exact: true }).check();
  await button(dialog, 'OK').click();
  const rows = page.locator('tbody tr:visible');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Alpha');
  await button(page, 'Export Excel').click();
  const download = page.waitForEvent('download');
  await button(page, 'Export Visible').click();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(await (await download).path());
  const tab = workbook.worksheets[0];
  expect(tab.rowCount).toBe(2);
  expect(tab.getRow(1).values).toContain('Specialist');
  expect(tab.getRow(2).values).toContain('SL, SC');
  await button(page, 'Clear filters').click();
  await expect(rows).toHaveCount(2);
  await button(page, '+ Add filter').click();
  await expect(button(dialog, 'Specialist')).toBeVisible();
});

test('all multi-value sheet columns offer distinct choices, preserving punctuation', async ({ page }) => {
  test.setTimeout(60000);
  await openDirectory(page, '/contacts/', 1220, true);
  await page.evaluate(() => window.deploymentReady());
  const dialog = page.getByRole('dialog');
  await button(page, 'Columns').click();
  await button(dialog, 'All').click();
  await button(dialog, 'Apply').click();
  const choices = {
    Levels: 'P2', Subjects: 'EL', FT: '1C', Roles: 'TL', Employment: 'EO', Specialist: 'MTL',
    ...Object.fromEntries(
      ['Dept', 'Committees', 'CCAs', 'PLT', 'Events', 'Duties'].map((key) => [key, 'Arts, Culture']),
    ),
  };
  for (const [column, name] of Object.entries(choices)) {
    await button(page, 'Filter ' + column).click();
    await button(dialog, 'Clear').click();
    await dialog.getByLabel(name, { exact: true }).check();
    await button(dialog, 'OK').click();
    const rows = page.locator('tbody tr:visible');
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText('Alpha');
    await button(page, 'Clear filters').click();
  }
});

test('A level includes its form teachers and still pairs with the chosen subject', async ({ page }) => {
  await openDirectory(page, '/contacts/', 1220);
  await page.evaluate(async () => {
    const { renderDirectory } = await import('./contacts-directory.js');
    renderDirectory(document.querySelector('#page'), {
      user: { role: 'user' },
      deploymentAvailable: true,
      people: [
        { id: 'ft', name: 'Form teacher', active: 'Y', teachingAssignments: [
          { subject: 'FT', level: 1, groupName: '1A' },
          { subject: 'EL', level: 2, groupName: '2B' },
        ] },
        { id: 'el', name: 'English teacher', active: 'Y', teachingAssignments: [
          { subject: 'EL', level: 1, groupName: '1B' },
        ] },
      ],
    }, { status() {} });
  });
  const dialog = page.getByRole('dialog', { name: 'Filters' });
  await button(page, '+ Add filter').click();
  await button(dialog, 'Levels').click();
  await dialog.getByLabel('P1', { exact: true }).check();
  await expect(button(dialog, 'Show 2 contacts')).toBeVisible();
  await button(dialog, '+ Add filter').click();
  await button(dialog, 'Subjects').click();
  await dialog.getByLabel('EL', { exact: true }).check();
  await button(dialog, 'Show 1 contact').click();
  await expect(page.locator('tbody tr:visible')).toContainText('English teacher');
});

test('Name filters keep commas within one person’s name', async ({ page }) => {
  await openDirectory(page, '/contacts/', 1220);
  await page.evaluate(async () => {
    const { renderDirectory } = await import('./contacts-directory.js');
    renderDirectory(document.querySelector('#page'), {
      user: { role: 'user' },
      deploymentAvailable: true,
      people: [
        { id: 'a', name: 'Test, A', statutoryName: 'Example, Alex', active: 'Y' },
        { id: 'b', name: 'Test, B', statutoryName: 'Example, Bo', active: 'Y' },
      ],
    }, { status() {} });
  });
  const dialog = page.getByRole('dialog', { name: 'Filters' });
  for (const [field, value] of [['TTb Name', 'Test, A'], ['Statutory Name', 'Example, Alex']]) {
    await button(page, '+ Add filter').click();
    await button(dialog, field).click();
    await expect(dialog.locator('.directory-values label')).toHaveCount(2);
    await dialog.getByLabel(value, { exact: true }).check();
    await button(dialog, 'Show 1 contact').click();
    await expect(page.locator('tbody tr:visible')).toContainText('Test, A');
    await button(page, 'Clear filters').click();
  }
});
