import {test, expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';

test('Import links only unique identical names and flags manual differences and duplicate rows', async ({page})=>{
  // Load the real picker without a workbook or a save endpoint.
  await page.route('**/*', async route=>{
    const url=new URL(route.request().url());
    if (url.origin!=='https://links.test') return route.abort();
    if (url.pathname==='/') return route.fulfill({contentType:'text/html',body:
      '<link rel="stylesheet" href="/table.css"><link rel="stylesheet" href="/roster-operations.css"><main></main>'});
    if (!/^\/[a-z0-9-]+\.(js|css)$/.test(url.pathname)) return route.abort();
    const text=await readFile(new URL('../public'+url.pathname,import.meta.url),'utf8');
    return route.fulfill({contentType:url.pathname.endsWith('.css')?'text/css':'text/javascript',
      body:url.pathname==='/roster-import.js'?text+'\nexport {linkStaff};':text});
  });
  await page.goto('https://links.test/');
  await page.evaluate(async()=>{
    const {linkStaff}=await import('/roster-import.js');
    const names=Array.from({length:400},(_,i)=>'Teacher '+i);
    const staff=names.map((name,i)=>({id:'staff'+i,name}));
    names[1]='Missing';
    names[2]='Teacher 3';
    staff[4].name='TEACHER 5';
    linkStaff(document.querySelector('main'),names,staff,()=>{});
  });
  const field=page.locator('[data-name-match]');
  const summary=page.getByRole('status');
  await expect(field).toHaveCount(400);
  await expect(field.nth(0)).toHaveValue('staff0');
  await expect(summary).toContainText('395 identical · 0 different · 2 missing · 3 duplicate rows');
  await expect(page.locator('option')).toHaveCount(795);
  for (let i=1;i<=5;i++) {
    await expect(field.nth(i)).toHaveValue('');
    await expect(field.nth(i)).toHaveAttribute('aria-invalid','true');
  }
  async function choose(name) {
    await field.nth(1).click();
    await page.getByRole('combobox',{name:'Search staff'}).fill(name);
    await page.getByRole('listbox',{name:'Staff matches'}).getByRole('option',{name,exact:true}).click();
  }
  await choose('Teacher 0');
  await expect(field.nth(0)).toHaveAccessibleDescription(/Duplicate link/);
  await expect(field.nth(1)).toHaveAccessibleDescription(/Duplicate link/);
  await choose('Teacher 1');
  await page.getByRole('button',{name:'Match identical names'}).click();
  await expect(field.nth(1)).toHaveValue('staff1');
  await expect(field.nth(0)).toHaveAttribute('data-name-match','exact');
  await expect(field.nth(1)).toHaveAccessibleDescription(/Names differ/);
  await expect(field.nth(1)).toHaveCSS('box-shadow',/rgb\(133, 80, 0\)/);
  await expect(field.nth(2)).toHaveCSS('box-shadow',/rgb\(162, 28, 50\)/);
  await expect(summary).toContainText('395 identical · 1 different · 1 missing · 3 duplicate rows');
});
