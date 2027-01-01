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
      id:window.changed && period===2 ? 'replacement' : 'form',period,subject:window.variants && period===2 ? ' ＦＯＲＭ ' : 'Form',className:'3A',
      venue:(window.newVenue && period===2 || window.variants && period>=4) ? 'Studio' : 'Hall',
      groupName:window.variants && period>=3 ? 'Group 2' : '',

    })),colleagues:[
      {id:'tim',name:'Tim',lessons:[],available:[1],combine:[]},
      {id:'pat',name:'Pat',lessons:[{id:'art',period:1,subject:'Art'}],available:[],combine:window.unavailable?[]:[1]}
    ]})};
    const review=reportReview(ctx,{},date=>date);
    document.querySelector('main').append(review.panel);
    window.reopen=(periods=[1,2])=>review.show({periods},people[0].email,
      window.singleDay ? ['2027-01-04'] : ['2027-01-04','2027-01-05'],input=>{window.receipt=input;},window.justAmy ? people.slice(0,1) : people);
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
  page.once('dialog',async dialog=>{prompts.push(dialog.message());await dialog.dismiss();});
  await submit.click();
  expect(prompts).toEqual([expect.stringContaining('no matching lesson')]);
  expect(await page.evaluate(()=>window.receipt)).toBeUndefined();
  page.on('dialog',async dialog=>{prompts.push(dialog.message());await dialog.accept();});
  await page.getByRole('button',{name:'No relief instructions'}).click();
  await submit.click();
  expect(prompts).toHaveLength(2);
  expect(prompts[1]).toContain('all selected teachers and dates');
  expect(await page.evaluate(()=>window.receipt)).toEqual({periods:[1,2,3],instructionsNA:true});
});

test('deselecting a period omits its note without warning',async ({page})=>{
  await openReview(page);
  await page.evaluate(()=>{window.singleDay=true;return window.reopen([2]);});
  await page.getByLabel(/Instructions for P2/).fill('Excluded');
  await page.evaluate(()=>window.reopen([1]));
  await page.getByRole('button',{name:'Submit absence'}).click();
  expect(await page.evaluate(()=>window.receipt)).toEqual({periods:[1]});
});

test('repeated review refreshes unchanged selections and splits a lesson with a new venue',async({page})=>{
  await openReview(page);
  await page.getByLabel('Instructions for P1 to P2').fill('Hall only');
  await page.evaluate(()=>{window.newVenue=true; return window.reopen();});
  await expect(page.getByLabel('Instructions for P1',{exact:true})).toHaveValue('Hall only');
  await expect(page.getByLabel('Instructions for P2',{exact:true})).toHaveValue('');
});

test('instruction opt out retains private drafts, including general notes, without submitting them',async({page})=>{
  await openReview(page);
  await page.evaluate(()=>{window.singleDay=true; return window.reopen();});
  const text=page.getByLabel('Instructions for P1 to P2');
  const general=page.getByLabel('General note for this absence');
  await text.fill('Keep this note');
  await general.fill('Everyone');
  const prompts=[];
  page.on('dialog',async dialog=>{prompts.push(dialog.message());await dialog.accept();});
  const skip=page.getByRole('button',{name:'No relief instructions'});
  await skip.click();
  await expect(text).toHaveValue('Keep this note');
  await expect(text).not.toBeEditable();
  await expect(general).not.toBeEditable();
  await skip.click();
  await expect(text).toBeEditable();
  await expect(general).toHaveValue('Everyone');
  expect(prompts).toHaveLength(1);
  await skip.click();
  expect(prompts).toHaveLength(2);
  await page.getByRole('button',{name:'Submit absence'}).click();
  expect(await page.evaluate(()=>window.receipt)).toEqual({periods:[1,2],instructionsNA:true});
});

test('matching adjacent lessons share one field but a changed group, venue or gap splits them',async({page})=>{
  await openReview(page);
  await page.evaluate(()=>{window.variants=true;return window.reopen([1,2,3,4,6]);});
  await expect(page.getByLabel('Instructions for P1 to P2')).toBeVisible();
  for(const p of [3,4,6]) await expect(page.getByLabel('Instructions for P'+p,{exact:true})).toBeVisible();
});

test('changing teacher chips retains only the selected teacher’s lesson and personal note',async({page})=>{
  await openReview(page);
  await page.getByLabel('Instructions for P1 to P2').fill('For Amy');
  await page.getByLabel('Note for this teacher and date').fill('Amy only');
  await page.getByLabel('Absent teacher').selectOption({label:'Ben'});
  await page.getByLabel('Instructions for P1 to P2').fill('For Ben');
  await page.getByLabel('Note for this teacher and date').fill('Ben only');
  await page.evaluate(()=>{window.justAmy=true;return window.reopen();});
  await expect(page.getByLabel('Instructions for P1 to P2')).toHaveValue('For Amy');
  page.once('dialog',d=>d.accept());
  await page.getByRole('button',{name:'Submit absence'}).click();
  const sent=await page.evaluate(()=>window.receipt);
  expect(sent.plan.map(p=>p.text)).toEqual(['For Amy','For Amy']);
  expect(sent.generalNotes).toEqual([{date:'2027-01-04',email:'Amy@gsps.edu.sg',text:'Amy only'}]);
});

test('own arrangements are local, replaceable and rechecked on refresh',async({page})=>{
  await openReview(page);
  await page.evaluate(()=>{window.singleDay=true; return window.reopen();});
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  const own='Own arrangements', keep='Keep arrangements', choose='P1 · Form · 3A · Hall';
  await click(own);
  await click(choose);
  await click('Cover by Tim · P1');
  await click('Close arrangements');
  await click(own);
  await expect(page.locator('.arrange-summary button')).toHaveCount(0);
  await click(choose);
  await click('Cover by Tim · P1');
  await page.getByLabel('Find colleagues').fill('pat');
  await click('Combine with Pat · P1');
  await expect(page.locator('.arrange-summary button')).toHaveCount(1);
  await click(keep);
  expect(await page.evaluate(()=>window.receipt)).toBeUndefined();
  await page.evaluate(()=>window.reopen([1,2,3]));
  await expect(page.locator('.review-summary')).toContainText('Pat');
  await click(own);
  await page.evaluate(()=>{window.unavailable=true;});
  await click('Refresh availability');
  await expect(page.getByRole('button',{name:keep})).toBeDisabled();
  await page.getByRole('button',{name:/Remove P1 · Unavailable/}).click();
  await click(choose);
  await click('Cover by Tim · P1');
  await click(keep);
  await click('Submit absence');
  const sent=await page.evaluate(()=>window.receipt);
  expect(sent.plan).toEqual([expect.objectContaining({period:1,staffId:'tim',lessonId:'form'})]);
});

test('one colleague cannot cover simultaneous periods for two teachers in a report',async({page})=>{
  await openReview(page);
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  const own='Own arrangements', select='P1 · Form · 3A · Hall';
  await click(own);
  await click(select);
  await click('Cover by Tim · P1');
  await click('Keep arrangements');
  await page.getByLabel('Absent teacher').selectOption({label:'Ben'});
  await click(own);
  await click(select);
  await expect(page.getByRole('button',{name:'Cover by Tim · P1'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Combine with Pat · P1'})).toBeVisible();
  expect(await page.evaluate(()=>window.receipt)).toBeUndefined();
});

for (const label of ['Instructions for P1 to P2','Note for this teacher and date','General note for this absence'])
test('confirm omission of '+label+' across teachers and dates and restore the draft',async({page})=>{
  await openReview(page);
  const text=page.getByLabel(label);
  await text.fill('Keep my draft');
  await page.getByLabel('Absent teacher').selectOption({label:'Ben'});
  await page.getByLabel('Absence date').selectOption('2027-01-05');
  const skip=page.getByRole('button',{name:'No relief instructions'});
  const prompts=[];
  page.on('dialog',async d=>{
    prompts.push(d.message());
    if(prompts.length===1) await d.dismiss();
    else await d.accept();
  });
  await skip.click();
  expect(prompts).toHaveLength(1);
  expect(prompts[0]).toContain('all selected teachers and dates');
  expect(prompts[0]).not.toContain('Keep my draft');
  await expect(skip).toHaveAttribute('aria-pressed','false');
  await expect(text).toBeEditable();
  await skip.click();
  await expect(text).not.toBeEditable();
  await skip.click();
  expect(prompts).toHaveLength(2);
  await page.getByLabel('Absent teacher').selectOption({label:'Amy'});
  await page.getByLabel('Absence date').selectOption('2027-01-04');
  await expect(text).toHaveValue('Keep my draft');
  expect(await page.evaluate(()=>window.receipt)).toBeUndefined();
});

test('empty, whitespace, deselected periods and removed teachers do not trigger omission prompts',async({page})=>{
  await openReview(page);
  await page.getByLabel('Instructions for P1 to P2').fill('Unselected');
  await page.getByLabel('Absent teacher').selectOption({label:'Ben'});
  await page.getByLabel('Note for this teacher and date').fill('Removed');
  await page.evaluate(()=>{window.singleDay=true;window.justAmy=true;return window.reopen([3]);});
  await page.getByLabel('General note for this absence').fill('   ');
  const prompts=[];
  page.on('dialog',async d=>{prompts.push(d.message());await d.dismiss();});
  await page.getByRole('button',{name:'No relief instructions'}).click();
  await page.getByRole('button',{name:'Submit absence'}).click();
  expect(prompts).toEqual([]);
  expect(await page.evaluate(()=>window.receipt)).toEqual({periods:[3],instructionsNA:true});
});

test('full length notes stay scoped and materialise once per reviewed lesson',async({page})=>{
  await openReview(page);
  await page.evaluate(()=>{window.singleDay=true;return window.reopen();});
  const note='課'.repeat(7996)+'\n"📚', common='Common'.padEnd(8000,'中'), individual='Amy'.padEnd(8000,'個');
  for (const [label,value] of [['Instructions for P1 to P2',note],['General note for this absence',common],
    ['Note for this teacher and date',individual]]) {
    const field=page.getByLabel(label,{exact:true});
    await expect(field).toHaveAttribute('maxlength','8000');
    await field.fill(value);
    await expect(field.locator('+ .note-counter')).toHaveText('8000 / 8000 characters');
  }
  await page.getByLabel('Absent teacher').selectOption({label:'Ben'});
  await expect(page.getByLabel('Instructions for P1 to P2')).toHaveValue('');
  await expect(page.getByLabel('Note for this teacher and date')).toHaveValue('');
  await expect(page.getByLabel('General note for this absence')).toHaveValue(common);
  await page.getByRole('button',{name:'Submit absence'}).click();
  const sent=await page.evaluate(()=>window.receipt);
  expect(sent.generalNote).toBe(common);
  expect(sent.generalNotes).toEqual([{date:'2027-01-04',email:'Amy@gsps.edu.sg',text:individual}]);
  expect(sent.plan.map(p=>[p.email,p.period,p.text])).toEqual([1,2].map(p=>['Amy@gsps.edu.sg',p,note]));
  expect(sent.instructionsNA).toBeUndefined();
});

test('omission sends the teacher’s proposal without any general, individual or teaching draft',async({page})=>{
  await openReview(page);
  await page.evaluate(()=>{window.singleDay=true;return window.reopen();});
  for (const label of ['General note for this absence','Note for this teacher and date','Instructions for P1 to P2'])
    await page.getByLabel(label,{exact:true}).fill('Private draft '+label);
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  await click('Own arrangements');
  await click('P1 · Form · 3A · Hall');
  await click('Cover by Tim · P1');
  await click('Keep arrangements');
  page.once('dialog',dialog=>dialog.accept());
  await click('No relief instructions');
  await click('Submit absence');
  const sent=await page.evaluate(()=>window.receipt);
  expect(sent.instructionsNA).toBe(true);
  expect(sent.plan).toEqual([{email:'Amy@gsps.edu.sg',date:'2027-01-04',period:1,lessonId:'form',
    lessonDetails:['Form','3A','Hall',''],staffId:'tim'}]);
  expect(JSON.stringify(sent)).not.toMatch(/Private draft|generalNote/);
});
