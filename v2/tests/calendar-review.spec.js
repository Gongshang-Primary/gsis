import { test, expect } from '@playwright/test';
import { editOccurrences } from '../public/calendar-series.js';
import { readFile } from 'node:fs/promises';
import { calendarView } from './calendar-navigation.mjs';
import { apply, view } from '../server/suite-calendar.mjs';

const admin={role:'admin',email:'admin@example.test'};
const author={role:'user',email:'author@example.test'};
const editor={role:'power',email:'editor@example.test'};
const action=(root,name)=>root.getByRole('button',{name,exact:true});
const base=()=>({years:{2027:{
  terms:[],events:[],lanes:['Day','Clubs','Private activities'],
  shifts:[{lane:'Clubs',first:'Early',second:'Late'},
    {lane:'Private activities',first:'Group A',second:'Group B'}],
  laneSchedule:{'Private activities':null,Clubs:{1:{from:'13:00',to:'14:00'}}},
}}});
const publish=(state,visible)=>apply({publishYear:'2027',visible},state,admin);

async function load(page,initial,user,recovered) {
  let state=initial;
  const saves=[], errors=[];
  await page.setViewportSize({width:390,height:800});
  await page.clock.setFixedTime(new Date('2027-01-04T01:00:00Z'));
  page.on('pageerror',error=>errors.push(error.message));
  await page.exposeFunction('recordCalendar',next=>{
    state=apply(next,state,user);
    saves.push(next);
    return view(state,user);
  });
  await page.route('**/*',async route=>{
    const {origin,pathname}=new URL(route.request().url());
    if (origin!=='https://calendar.test' || route.request().method()!=='GET' || pathname.includes('/api/')) {
      errors.push('Unexpected request');
      return route.abort();
    }
    if (pathname==='/') return route.fulfill({contentType:'text/html',
      body:'<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/base.css">'+
        '<link rel="stylesheet" href="/table.css"><main></main><output></output>'});
    if (pathname==='/favicon.ico') return route.fulfill({status:204});
    const body=await readFile(new URL('../public'+pathname,import.meta.url));
    return route.fulfill({body,contentType:pathname.endsWith('.js')?'text/javascript':
      pathname.endsWith('.css')?'text/css':'image/png'});
  });
  await page.goto('https://calendar.test/');
  await page.evaluate(async ({data,user,recovered})=>{
    if (recovered) sessionStorage.setItem('gsis.calendar.draft.1:'+user.email,JSON.stringify({
      role:user.role,revision:1,before:data.years,after:recovered.years,
    }));
    const {mount}=await import('./suite-calendar.js');
    const ctx=window.calendarContext={revision:1,user,data,venues:[],
      status(text){document.querySelector('output').textContent=text;},
      async save(next){this.data=await window.recordCalendar(next);this.revision++;}};
    mount(document.querySelector('main'),ctx);
  },{data:view(state,user),user,recovered});
  return {state:()=>state,saves,errors,dialog:page.locator('dialog[open]')};
}

for (const [condition,source,hidden] of [
  ['absent',()=>({}),true],
  ['unpublished',base,true],
  ['withheld',()=>publish(publish(base(),true),false),true],
  ['published',()=>publish(base(),true),false],
]) test('Proposal visibility and explicit override when the year is '+condition,async({page})=>{
  const initial=source();
  const {state,saves,dialog,errors}=await load(page,initial,author);
  await calendarView(page,'My submissions');
  await action(page,'Propose event').click();
  const visibility=dialog.getByLabel(/Keep hidden from general staff/);
  await expect(visibility).toBeChecked({checked:hidden});
  if (hidden) await expect(dialog).not.toContainText(/Private activities|Group A/);
  await visibility.setChecked(!hidden);
  await dialog.getByLabel('Event name',{exact:true}).fill('Staff proposal');
  await action(dialog,'Submit').click();
  await expect(dialog).toHaveCount(0);
  expect(saves).toHaveLength(1);
  expect(state().requests[0]).toMatchObject({status:'Pending',hidden:!hidden});
  expect(state().years).toEqual(initial.years);
  expect(errors).toEqual([]);
});

test('Editors review date, repeat, audience and visibility before assigning a removed category',async({page})=>{
  const start='2027-01-04';
  const proposal={action:'submit',start,end:start,from:'13:00',to:'14:00',title:'Music practice',
    audience:'Staff and parents',parentText:'Music for families',parentDetails:'Enter via Gate 1',
    venue:'Hall',lane:'Earlier category',description:'Bring a pencil.',notes:'Please check the hall.',
    recurrence:{start,frequency:'weekly',interval:1,count:2}};
  const initial=apply({eventRequest:proposal},base(),author);
  const {dialog,state,saves,errors}=await load(page,initial,editor);
  await calendarView(page,'Submissions');
  await expect(page.locator('main')).toContainText('Please check the hall.');
  await action(page,'Add to draft').click();
  for (const value of [start,'13:00 to 14:00','Every 1 week · 2 occurrences','Staff and parents',
    'Music for families','Enter via Gate 1','Hidden from general staff','Hall','Bring a pencil.','Please check the hall.','Earlier category'])
    await expect(dialog).toContainText(value);
  expect(await dialog.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
  const category=dialog.getByLabel('Category',{exact:true});
  await expect(category).toHaveValue('');
  await action(dialog,'Add to draft').click();
  expect(saves).toEqual([]);
  await category.selectOption('Clubs');
  await dialog.getByLabel('Shift',{exact:true}).selectOption('PM_II');
  await action(dialog,'Add to draft').click();
  await expect(dialog).toHaveCount(0);
  expect(state().requests[0].status).toBe('Added to draft');
  expect(state().years[2027].events).toHaveLength(2);
  for (const event of state().years[2027].events)
    expect(event).toMatchObject({hidden:true,lane:'Clubs',shift:'PM_II',audience:'Staff and parents'});
  expect(state().years[2027]).not.toHaveProperty('published');
  expect(errors).toEqual([]);
});

test('School term checks reject empty dates, reversed ranges and overlap before staging',async({page})=>{
  const initial=base();
  initial.years[2027].terms=[{id:crypto.randomUUID(),name:'First',start:'2027-01-04',end:'2027-01-11'}];
  const {dialog,saves,errors}=await load(page,initial,admin);
  await calendarView(page,'Year setup');
  await action(page,'Add term').click();
  await dialog.getByLabel('Name',{exact:true}).fill('Second');
  const start=dialog.getByLabel('First day'), end=dialog.getByLabel('Last day');
  for (const [first,last] of [['','2027-02-01'],['2027-02-01',''],['2027-02-02','2027-02-01'],
    ['2027-01-11','2027-02-01'],['2027-02-01','2028-01-01']]) {
    await start.fill(first);
    await end.fill(last);
    await action(dialog,'Apply changes').click();
    await expect(dialog).toBeVisible();
    expect(await page.evaluate(()=>window.calendarContext.calendarDraft.dirty)).toBe(false);
  }
  await start.fill('2027-01-12');
  await end.fill('2027-02-01');
  await action(dialog,'Apply changes').click();
  await expect(dialog).toHaveCount(0);
  await calendarView(page,'Weekly view');
  await action(page,'Save').click();
  await expect.poll(()=>saves.length).toBe(1);
  expect(saves[0].years[2027].terms.map(t=>t.name)).toEqual(['First','Second']);
  expect(errors).toEqual([]);
});

test('A recovered incomplete school term can be corrected without losing the local draft',async({page})=>{
  const recovered=base();
  recovered.years[2027].terms=[{id:crypto.randomUUID(),name:'Saved locally',start:'',end:'2027-02-01'}];
  recovered.years[2027].dayNotes={'2027-01-07':'Keep this note'};
  const {dialog,saves,errors}=await load(page,base(),admin,recovered);
  await calendarView(page,'Weekly view');
  await expect(page.locator('.cal-save-error')).toContainText('Year setup');
  await expect(action(page,'Save')).toBeDisabled();
  await calendarView(page,'Year setup');
  await action(page,'Edit').first().click();
  await dialog.getByLabel('First day').fill('2027-01-04');
  await action(dialog,'Apply changes').click();
  await action(page,'Save').click();
  await expect.poll(()=>saves.length).toBe(1);
  expect(saves[0].years[2027].dayNotes['2027-01-07']).toBe('Keep this note');
  expect(errors).toEqual([]);
});

test('Entire series checks the actual times on a moved occurrence before staging',async({page})=>{
  const initial=base();
  const event={title:'Meeting',start:'2027-01-04',end:'2027-01-04',lane:'Day',
    from:'09:00',to:'10:00',audience:'Staff',venue:'Hall',parentText:'',notes:''};
  const events=editOccurrences([],'2027',null,event,{start:event.start,frequency:'weekly',interval:1,count:2});
  initial.years[2027].events=editOccurrences(events,'2027',events[1],{...event,
    start:'2027-01-12',end:'2027-01-12',from:'08:00',to:'09:00'});
  const {dialog,saves,errors}=await load(page,initial,admin);
  await calendarView(page,'Events');
  await action(page,'Edit').first().click();
  await dialog.getByLabel('Edit',{exact:true}).selectOption('all');
  await dialog.getByLabel('From',{exact:true}).fill('09:30');
  await action(dialog,'Apply changes').click();
  await expect(dialog.getByRole('alert')).toContainText('2027-01-12');
  expect(await page.evaluate(()=>window.calendarContext.calendarDraft.dirty)).toBe(false);
  await dialog.getByLabel('To',{exact:true}).fill('10:30');
  await action(dialog,'Apply changes').click();
  await expect(dialog).toHaveCount(0);
  await action(page,'Save').click();
  await expect.poll(()=>saves.length).toBe(1);
  expect(saves[0].years[2027].events[1]).toMatchObject({start:'2027-01-12',from:'09:30',to:'10:30'});
  expect(errors).toEqual([]);
});

test('Category review rejects invalid drafts and requires a fresh removal decision before staging',async({page})=>{
  const initial=base();
  initial.years[2027].events.push({id:crypto.randomUUID(),title:'Planning',start:'2027-01-04',end:'2027-01-04',
    from:'13:00',to:'14:00',lane:'Clubs',shift:'PM_I',hidden:true,venue:'',notes:'',audience:'Staff',parentText:''});
  const saved=publish(initial,true);
  const {dialog,state,saves,errors}=await load(page,saved,admin);
  await calendarView(page,'Year setup');
  await action(page,'Edit categories').click();
  const list=dialog.getByLabel('One category per line'), applyButton=action(dialog,'Apply changes');
  const error=dialog.getByRole('alert');
  for (const [value,issue] of [
    ['',/1 to 50/],['Day\n day \nClubs',/distinct/],['Day\nPrivate activities',/Clubs still has events/],
  ]) {
    await list.fill(value);
    await applyButton.click();
    await expect(error).toContainText(issue);
    expect(await page.evaluate(()=>window.calendarContext.calendarDraft.dirty)).toBe(false);
  }
  await list.fill('Clubs\nDay');
  await expect(dialog).toContainText('Private activities · category schedule · split shifts Group A and Group B');
  await applyButton.click();
  await expect(error).toContainText('confirm');
  const confirm=dialog.getByLabel('Remove these categories and their settings.');
  await confirm.check();
  await list.fill('Day\nClubs');
  await expect(confirm).not.toBeChecked();
  await action(dialog,'Cancel').click();
  await expect(action(page,'Save')).toBeDisabled();
  await action(page,'Edit categories').click();
  await list.fill('Clubs\nDay');
  await confirm.check();
  await applyButton.click();
  await expect(dialog).toHaveCount(0);
  expect(saves).toEqual([]);
  await action(page,'Save').click();
  await expect(action(page,'Save')).toBeDisabled();
  expect(saves).toHaveLength(1);
  const changed=state().years[2027];
  expect(changed.lanes).toEqual(['Clubs','Day']);
  expect(changed.shifts).toEqual([saved.years[2027].shifts[0]]);
  expect(Object.keys(changed.laneSchedule)).toEqual(['Clubs']);
  expect(changed.published).toEqual(saved.years[2027].published);
  expect(changed.events).toEqual(saved.years[2027].events);
  expect(errors).toEqual([]);
});

for (const series of [false, true]) test('Calendar keeps event edits when backing out of deletion' +
    (series ? ' for a series' : ''), async ({ page }) => {
  const initial = base();
  const event = { title: 'Staff briefing', start: '2027-01-04', end: '2027-01-04', lane: 'Day',
    from: '09:00', to: '10:00', audience: 'Staff', venue: 'Hall', parentText: '', notes: '' };
  initial.years[2027].events = editOccurrences([], '2027', null, event,
    series ? { start: event.start, frequency: 'weekly', interval: 1, count: 2 } : null);
  const { saves, errors } = await load(page, publish(initial, true), admin);
  await page.setViewportSize(series ? { width: 1366, height: 820 } : { width: 360, height: 740 });
  await calendarView(page, 'Events');
  await action(page, 'Edit').first().click();
  const editor = page.getByRole('dialog', { name: 'Edit event' });
  const confirmation = page.getByRole('dialog', { name: 'Delete Staff briefing?' });
  if (series) await editor.getByLabel('Edit', { exact: true }).selectOption('all');
  await editor.getByLabel('Event name').fill('Revised briefing');
  await editor.getByPlaceholder('Type a custom venue').fill('Studio');
  await action(editor, 'Delete').click();
  await expect(confirmation).toBeVisible();
  if (series) await page.keyboard.press('Escape');
  else await action(confirmation, 'Cancel').click();
  await expect(editor.getByLabel('Event name')).toHaveValue('Revised briefing');
  await expect(editor.getByPlaceholder('Type a custom venue')).toHaveValue('Studio');
  if (series) await expect(editor.getByLabel('Edit', { exact: true })).toHaveValue('all');
  await action(editor, 'Delete').click();
  await action(confirmation, 'Delete').click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(action(page, 'Edit')).toHaveCount(0);
  await expect(action(page, 'Save')).toBeEnabled();
  expect(saves).toEqual([]);
  expect(errors).toEqual([]);
});

test('Entire series shows the moved dates in the preview and before removing them', async ({ page }) => {
  const initial = base();
  const event = { title: 'Staff briefing', start: '2027-01-04', end: '2027-01-04', lane: 'Day',
    from: '09:00', to: '10:00', audience: 'Staff', venue: 'Hall', parentText: '', notes: '' };
  const events = editOccurrences([], '2027', null, event,
    { start: event.start, frequency: 'weekly', interval: 1, count: 3 });
  initial.years[2027].events = editOccurrences(events, '2027', events[1],
    { ...event, start: '2027-01-29', end: '2027-01-29' });
  const { saves, errors } = await load(page, initial, admin);
  await calendarView(page, 'Events');
  await action(page, 'Edit').first().click();
  const editor = page.getByRole('dialog', { name: 'Edit event' });
  await editor.getByLabel('Edit', { exact: true }).selectOption('all');
  const summary = editor.locator('.cal-recurrence[role=status]');
  await expect(summary).toContainText('3 occurrences from 4 Jan to 29 Jan');
  await editor.getByLabel('Occurrences', { exact: true }).fill('1');
  await expect(summary).toContainText('This removes 2 occurrences (18 Jan, 29 Jan)');
  expect(errors).toEqual([]);
  expect(saves).toEqual([]);
});
