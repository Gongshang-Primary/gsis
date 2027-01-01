import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';

async function openReview(page) {
  await page.route('**/*',route=>{
    const {pathname} = new URL(route.request().url());
    if (pathname==='/') return route.fulfill({contentType:'text/html',body:'<main></main>'});
    if (!/^\/[\w.-]+\.js$/.test(pathname)) return route.abort();
    return route.fulfill({path:fileURLToPath(new URL('../public'+pathname,import.meta.url))});
  });
  await page.goto('https://roster.test/');
  await page.evaluate(async ()=>{
    const {reportReview}=await import('./report-review.js');
    const people=['Amy','Ben'].map(name=>({name,email:name+'@gsps.edu.sg'}));
    const ctx={arrangementPreview:async({periods})=>({lessons:periods.map(period=>({
      id:window.changed && period===2 ? 'replacement' : 'form',period,subject:'Form',className:'3A',venue:'Hall'
    }))})};
    const review=reportReview(ctx,{},date=>date);
    document.querySelector('main').append(review.panel);
    window.reopen=(periods=[1,2])=>review.show({periods},people[0].email,
      window.singleDay ? ['2027-01-04'] : ['2027-01-04','2027-01-05'],input=>{window.receipt=input;},people);
    await window.reopen();
  });
}

test('review retains notes by teacher and date without writing before Submit',async ({page})=>{
  await openReview(page);
  const notes=page.getByLabel(/Instructions for P/);
  await notes.fill('Amy Monday');
  await page.getByLabel('Absent teacher').selectOption({label:'Ben'});
  await expect(notes).toHaveValue('');
  await page.getByLabel('Absence date').selectOption('2027-01-05');
  await notes.fill('Ben Tuesday');
  await page.getByLabel('General note for this absence').fill('For both');
  await page.evaluate(()=>window.reopen());
  await expect(notes).toHaveValue('Amy Monday');
  await expect(page.getByLabel('General note for this absence')).toHaveValue('For both');
  expect(await page.evaluate(()=>window.receipt)).toBeUndefined();
  page.once('dialog',d=>d.accept());
  await page.getByRole('button',{name:'Submit absence'}).click();
  await expect.poll(()=>page.evaluate(()=>window.receipt?.plan.map(p=>p.text))).toEqual([
    'Amy Monday','Amy Monday','Ben Tuesday','Ben Tuesday'
  ]);
});

test('a changed lesson warns on a visited date and never inherits the old note',async ({page})=>{
  await openReview(page);
  await page.evaluate(()=>{window.singleDay=true;return window.reopen([2]);});
  await page.getByLabel(/Instructions for P2/).fill('Original only');
  await page.evaluate(()=>{window.changed=true;return window.reopen([1,2,3]);});
  await expect(page.getByLabel(/Instructions for P1/)).toHaveValue('');
  const submit=page.getByRole('button',{name:'Submit absence'});
  const prompts=[];
  page.on('dialog',async dialog=>{prompts.push(dialog.message());await dialog.dismiss();});
  await submit.click();
  expect(prompts).toEqual([expect.stringContaining('no matching lesson')]);
  expect(await page.evaluate(()=>window.receipt)).toBeUndefined();
  await page.getByRole('button',{name:'No relief instructions'}).click();
  await submit.click();
  expect(prompts).toHaveLength(1);
  expect(await page.evaluate(()=>window.receipt)).toEqual({periods:[1,2,3]});
});

test('deselecting a period omits its note without warning',async ({page})=>{
  await openReview(page);
  await page.evaluate(()=>{window.singleDay=true;return window.reopen([2]);});
  await page.getByLabel(/Instructions for P2/).fill('Excluded');
  await page.evaluate(()=>window.reopen([1]));
  await page.getByRole('button',{name:'Submit absence'}).click();
  expect(await page.evaluate(()=>window.receipt)).toEqual({periods:[1]});
});
