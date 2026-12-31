import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';

async function open(page, scenario) {
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'https://contacts.test') return route.abort();
    if (url.pathname === '/') return route.fulfill({
      contentType:'text/html', body:'<main></main><p role="status"></p>',
    });
    if (!/^\/[\w.-]+\.js$/.test(url.pathname)) return route.abort();
    return route.fulfill({path:fileURLToPath(new URL('../public'+url.pathname,import.meta.url))});
  });
  await page.goto('https://contacts.test/');
  await page.evaluate(async scenario => {
    const {renderProfiles} = await import('./contacts-admin.js');
    window.requests = [];
    window.refreshes = 0;
    let writes = 0;
    window.view = renderProfiles(document.querySelector('main'), {}, {
      status(message) { document.querySelector('[role=status]').textContent = message; },
      showInactive:false, onVisibilityChange() {},
      async api(action, body) {
        if (action === 'data') return {
          editable:true, fields:['EXT'],
          rows:[{id:'fixture', name:'Example', status:'Active', directoryOnly:true, values:['101']}],
        };
        window.requests.push({action,body:structuredClone(body)});
        if (action === 'save-receipt') {
          if (scenario === 'offline') throw Error('Offline');
          return {saved:scenario === 'accepted'};
        }
        if (!writes++) {
          if (scenario === 'conflict') throw Object.assign(Error('Record changed.'),{status:409});
          throw Error('Response lost');
        }
        return {saved:true};
      },
      async refresh() { window.refreshes++; throw Error('Refresh failed'); },
    });
  }, scenario);
  if (scenario === 'addition') return;
  const field = page.getByLabel('Example · EXT');
  await field.fill('102');
  await page.getByRole('button', {name:'Save changes'}).click();
  return field;
}

test('Edit Info confirms an accepted write by receipt even when refreshing fails', async ({page}) => {
  await open(page, 'accepted');
  await expect(page.getByRole('status')).toContainText('Changes saved');
  expect(await page.evaluate(() => window.refreshes)).toBe(1);
  const requests = await page.evaluate(() => window.requests);
  expect(requests.map(r => r.action)).toEqual(['save-data','save-receipt']);
  expect(requests[1].body).toEqual({requestId:requests[0].body.requestId});
  expect(await page.evaluate(() => window.view.dirty())).toBe(false);
  await expect(page.getByRole('button',{name:'Saved',exact:true})).toBeDisabled();
});

test('Edit Info freezes an uncertain batch and reuses its original save reference', async ({page}) => {
  const field = await open(page, 'offline');
  await expect(page.getByRole('status')).toContainText('Save unconfirmed');
  expect(await field.evaluate(input => !!input.closest('[inert]'))).toBe(true);
  expect(await page.evaluate(() => window.view.dirty())).toBe(true);
  await page.getByRole('button',{name:'Retry save'}).click();
  await expect(page.getByRole('status')).toContainText('Changes saved');
  const requests = await page.evaluate(() => window.requests);
  expect(requests.map(r => r.action)).toEqual(['save-data','save-receipt','save-data']);
  expect(requests[0]).toEqual(requests[2]);
});

test('Edit Info keeps conflicts editable and never retries a rejected batch automatically', async ({page}) => {
  const field = await open(page, 'conflict');
  await expect(page.getByRole('status')).toContainText('Record changed.');
  expect(await page.evaluate(() => window.requests.length)).toBe(1);
  await field.fill('103');
  await page.getByRole('button',{name:'Save changes'}).click();
  const [first,next] = await page.evaluate(() => window.requests);
  expect(next.body.requestId).not.toEqual(first.body.requestId);
  expect(next.body.changes[0]).toMatchObject({field:'EXT',value:'103',expected:'101'});
});

test('Add contact retries only the original details after losing a response', async ({page}) => {
  await open(page, 'addition');
  await page.getByRole('button',{name:'Add contact'}).click();
  const dialog=page.getByRole('dialog',{name:'Add contact'});
  const name=dialog.getByLabel('Display name');
  await name.fill('Example new person');
  const submit=dialog.getByRole('button',{name:'Add contact'});
  await submit.click();
  await expect(dialog.getByRole('alert')).toContainText('Save unconfirmed');
  await expect(name).toBeDisabled();
  await submit.click();
  await expect(dialog).toHaveCount(0);
  const requests=await page.evaluate(() => window.requests);
  expect(requests.map(r=>r.action)).toEqual(['add-contact','save-receipt','add-contact']);
  expect(requests[0]).toEqual(requests[2]);
  await expect(page.getByRole('status')).toContainText('Contact saved.');
});
