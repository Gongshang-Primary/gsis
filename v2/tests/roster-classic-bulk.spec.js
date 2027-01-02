import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {defaultPeriodStarts} from '../server/wa-roster.mjs';

const lessons=[
  {id:'art',subject:'Art',className:'4A',teachers:['Ada'],periods:'0',venue:'Art room'},
  {id:'group',subject:'Reading',className:'4A',groupOnly:true,teachers:['Bo'],periods:'0',venue:'Library'},
  {id:'meeting',subject:'Briefing',className:'',teachers:['Cal'],periods:'0',venue:'Office'},
  {id:'music',subject:'Music',className:'4B',teachers:['Dee'],periods:'0',venue:'Hall'},
  {id:'lab',subject:'Science',className:'4B',teachers:['Dee'],periods:'1',venue:'Lab'},
];

async function workspace(page,rows=lessons) {
  await page.route('**/*',async route=>{
    const {origin,pathname}=new URL(route.request().url());
    if(origin!=='https://roster.test')return route.abort();
    if(pathname==='/')return route.fulfill({contentType:'text/html',body:
      '<!doctype html><link rel="stylesheet" href="/roster-classic.css"><main></main>'});
    if(!/^\/[\w.-]+\.(js|css)$/.test(pathname))return route.abort();
    return route.fulfill({contentType:pathname.endsWith('.js')?'text/javascript':'text/css',
      body:await readFile(new URL('../public'+pathname,import.meta.url))});
  });
  await page.goto('https://roster.test/');
  await page.evaluate(async state=>{
    const {editor}=await import('/classic-editor.js');
    window.drafts=[];
    const board=editor({page:document.querySelector('main'),read:()=>state,live:()=>true,
      pending:()=>window.drafts.length ? {lessons:window.drafts.at(-1)} : null,
      retain:rows=>{window.drafts.push(rows);},
      resetDraft:()=>{window.drafts.length=0;}});
    await board.render();
  },{date:'2099-01-05',schoolPeriodStarts:Object.values(defaultPeriodStarts),initialised:true,version:1,
    canEdit:true,canApply:true,staff:['Ada','Bo','Cal','Dee'].map(name=>({name,id:name})),lessons:rows});
  return page.frameLocator('iframe[title="Suspended Timetable Advance Planner"]');
}

test('Original Class POV previews filtered rows and preserves standalone groups and classless lessons',async({page})=>{
  const frame=await workspace(page), dialog=frame.locator('dialog');
  await frame.locator('[data-filter=class]').fill('4A');
  await frame.locator('[data-period-view=class][data-period-apply="0"]').click();
  await expect(dialog).toContainText('2 lesson tiles in P0');
  await expect(dialog).toContainText('2 skipped without a class');
  await expect(dialog).toContainText('Rows outside the current search (1)');
  await dialog.locator('[name=subject]').fill('Music');
  const preview=dialog.getByRole('button',{name:'Preview changes'});
  await preview.click();
  await expect(dialog.getByRole('status')).toContainText('1 changed · 0 created · 1 unchanged');
  await expect(frame.locator('[data-undo]')).toBeDisabled();
  await dialog.locator('[name=subject]').fill('Drama');
  await expect(dialog.getByRole('status')).toBeEmpty();
  await preview.click();
  await expect(dialog.getByRole('status')).toContainText('2 changed · 0 created · 0 unchanged');
  expect(await page.evaluate(()=>window.drafts)).toEqual([]);
  await dialog.getByRole('button',{name:'Apply to period'}).click();
  const drafts=await page.evaluate(()=>window.drafts);
  expect(drafts).toHaveLength(1);
  expect(drafts[0].map(row=>row.subject)).toEqual(['Drama','Reading','Briefing','Drama','Science']);
  expect(drafts[0].slice(1,3)).toEqual(lessons.slice(1,3));
  await frame.locator('[data-undo]').click();
  expect(await page.evaluate(()=>window.drafts)).toEqual([]);
  const teacherTiles=frame.locator('[data-pane=teacher] [data-tile]');
  for (const lesson of lessons) await expect(teacherTiles.filter({hasText:lesson.subject}).first()).toBeVisible();
  await expect(teacherTiles.filter({hasText:'Drama'})).toHaveCount(0);
  await expect(frame.locator('[data-undo]')).toBeDisabled();
  await frame.locator('[data-redo]').click();
  expect(await page.evaluate(()=>window.drafts)).toEqual(drafts);
});

test('Original Teacher POV includes filtered rows and previews filling a period without applying it',async({page})=>{
  const frame=await workspace(page), dialog=frame.locator('dialog');
  await frame.locator('[data-filter=teacher]').fill('Ada');
  await frame.locator('[data-period-view=teacher][data-period-apply="1"]').click();
  await expect(dialog).toContainText('Rows outside the current search (3)');
  await dialog.locator('[name=subject]').fill('Assembly');
  await dialog.locator('[name=bulkMode][value=create]').check();
  await dialog.getByRole('button',{name:'Preview changes'}).click();
  await expect(dialog.getByRole('status')).toContainText('1 changed · 3 created · 0 unchanged');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(()=>window.drafts)).toEqual([]);
  await expect(frame.locator('[data-undo]')).toBeDisabled();
});

for (const method of ['click','drag','keyboard','Pit']) test('Class POV keeps all shared classes when moving by '+method,async({page})=>{
  const original={...lessons[0],suspended:false,className:'4A, 4B · Blue'};
  const frame=await workspace(page,[original,{...lessons[3],className:'4C'}]);
  const cell=(name,p)=>frame.locator('[data-target=class][data-row="form:4'+name+'"][data-period="'+p+'"]');
  const tile=cell('b',0).locator('[data-tile]');
  const target=cell('b',2);
  if(method==='drag') await tile.dragTo(target);
  else if(method==='keyboard') {
    await tile.press('Enter');
    await target.press('Enter');
  } else {
    await tile.click();
    if(method==='Pit') {
      await frame.locator('[data-pit-selected]').click();
      await expect(frame.locator('[data-pit-cards]')).toContainText('Art');
    }
    await target.click();
  }
  await expect(target.locator('[data-tile]')).toContainText('Art');
  const draft=()=>page.evaluate(()=>window.drafts.at(-1).find(row=>row.id==='art'));
  expect(await draft()).toEqual({...original,periods:'2'});
  await expect(cell('a',2).locator('[data-tile]')).toContainText('Art');
  if(method==='keyboard') await expect(target.locator('[data-tile]')).toBeFocused();
  if(method!=='click') return;
  if(await target.locator('[data-tile]').getAttribute('aria-pressed')==='false')
    await target.locator('[data-tile]').click();
  const messages=[];
  page.on('dialog',d=>{
    messages.push(d.message());
    return messages.length===1 ? d.dismiss() : d.accept();
  });
  await cell('c',3).click();
  expect(messages[0]).toMatch(/4A.*4B.*4C/);
  expect(await draft()).toEqual({...original,periods:'2'});
  await cell('c',3).click();
  expect(await draft()).toEqual({...original,periods:'3',className:'4C · Blue'});
  await frame.locator('[data-undo]').click();
  expect(await draft()).toEqual({...original,periods:'2'});
});

test('Enter previews a whole period without changing filtered lessons',async({page})=>{
  const frame=await workspace(page), dialog=frame.locator('dialog');
  await frame.locator('[data-filter=class]').fill('4A');
  await frame.locator('[data-period-view=class][data-period-apply="0"]').click();
  const subject=dialog.locator('[name=subject]');
  await subject.fill('Drama');
  await subject.press('Enter');
  expect(await page.evaluate(()=>window.drafts)).toEqual([]);
  await expect(dialog.getByRole('status')).toContainText('2 changed');
  await expect(frame.locator('[data-undo]')).toBeDisabled();
});

for (const [type,label] of [['teacher','Dee'],['class','4B']]) test('Original '+type+' row includes parked lessons in the preview and one undo',async({page})=>{
  const frame=await workspace(page), dialog=frame.locator('dialog');
  await frame.locator('[data-pane=teacher] [data-tile]').filter({hasText:'Science'}).click();
  await frame.locator('[data-pit-selected]').click();
  await expect(frame.locator('[data-pit-cards]')).toContainText('Science');
  const before=await page.evaluate(()=>window.drafts);
  expect(before).toHaveLength(1);
  const input=frame.getByLabel('Subject for '+label,{exact:true});
  await input.fill('Drama');
  await input.press('Enter');
  await expect(dialog).toContainText('2 lesson tiles including 1 in Card Pit');
  await dialog.getByRole('button',{name:'Preview changes'}).click();
  await expect(dialog.getByRole('status')).toContainText('2 changed · 0 created · 0 unchanged');
  expect(await page.evaluate(()=>window.drafts)).toEqual(before);
  await dialog.locator('[name=bulkMode][value=create]').check();
  await expect(dialog.getByRole('status')).toBeEmpty();
  await dialog.locator('[name=bulkMode][value=existing]').check();
  await dialog.getByRole('button',{name:'Apply to row'}).click();
  await expect(frame.locator('[data-pit-cards]')).toContainText('Drama');
  const drafts=await page.evaluate(()=>window.drafts);
  expect(drafts).toHaveLength(2);
  expect(drafts.at(-1).filter(row=>row.subject==='Drama')).toHaveLength(2);
  await frame.locator('[data-undo]').click();
  expect(await page.evaluate(()=>window.drafts.at(-1))).toEqual(before.at(-1));
});
