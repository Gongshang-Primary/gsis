import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';

test('review retains notes by teacher and date without writing before Submit',async ({page})=>{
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
    const ctx={arrangementPreview:async()=>({lessons:[1,2].map(period=>({
      id:'form',period,subject:'Form',className:'3A',venue:'Hall'
    }))})};
    const review=reportReview(ctx,{},date=>date);
    document.querySelector('main').append(review.panel);
    window.reopen=(periods=[1,2])=>review.show({periods},people[0].email,
      ['2027-01-04','2027-01-05'],input=>{window.receipt=input;},people);
    await window.reopen();
  });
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
