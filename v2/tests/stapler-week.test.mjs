import test from 'node:test';
import assert from 'node:assert/strict';
import {planWeekSheets} from '../public/stapler-week.js';
import {defaultPeriodStarts} from '../server/wa-roster.mjs';

const staff=[{id:'one',name:'Alex'}];
const date='2099-01-05',week='odd';
const subject={subject:'Art',periods:'1',className:'4A',teachers:['one']};
const input={date,version:0,lessons:[subject],staff,starts:Object.values(defaultPeriodStarts)};
const monday={date,week,lessons:[{...subject,subject:'Superseded'}],staff};
const tuesday={...monday,date:'2099-01-06',lessons:[{...subject,subject:'PE'}],
  classBreaks:[{className:'4A',periods:[3]}]};
const source={week,date,planVersion:0,starts:input.starts,days:[monday,tuesday],patternSource:'Original import'};
test('draft replaces only the matching weekday, including the exact date and source of each row',()=>{
  for (const key of ['single','odd','even']) {
    const days=source.days.map(day=>({...day,week:key}));
    const [teachers,classes]=planWeekSheets(input,{...source,days,week:key});
    assert.equal(teachers.rows.length,5);
    assert.deepEqual(teachers.rows[0].slice(0,6),['Alex','Monday','Plan',date,'','4A · Art']);
    assert.deepEqual(teachers.rows[1].slice(0,6),['Alex','Tuesday','Baseline',tuesday.date,'','4A · PE']);
    assert.equal(classes.rows[1][7],'Recess');
    assert.equal(classes.rows[2][4],'Day unavailable');
    assert.doesNotMatch(JSON.stringify([teachers,classes]),/Superseded/);
  }
});
test('never substitute a different week, duplicate name, unverified day or excess baseline period',()=>{
  for (const change of [{week:'even'},{days:[monday]},{days:[tuesday]},
    {patternSource:'Published week'},{patternSource:'Working timetable'},{days:[monday,tuesday,tuesday]},
    {days:[monday,{...tuesday,staff:[...staff,{id:'two',name:'Alex'}]}]},
    {days:[monday,{...tuesday,lessons:[{...subject,periods:'17'}]}]}])
    assert.throws(()=>planWeekSheets(input,{...source,...change}),/baseline|duplicate/i);
  assert.throws(()=>planWeekSheets({...input,staff:[...staff,{id:'two',name:'Alex'}]},source),/duplicate/);
});

test('a baseline spelling change keeps one form row and all distinct lesson and recess slots',()=>{
  const alias={...tuesday,lessons:[subject,{...subject,className:'P4A'},
    {...subject,className:'P4A',periods:'2',subject:'Dance'},{...subject,className:'P4A',venue:'Hall'}]};
  const [,classes]=planWeekSheets(input,{...source,days:[monday,alias]});
  assert.equal(classes.rows.length,5);
  assert.deepEqual(classes.rows[1].slice(5,8),['Art · Alex\nArt · Alex · Hall','Dance · Alex','Recess']);
});

test('Original workbook aliases are required on every weekday, including guest, blank and duplicate names',()=>{
  for (const person of [
    {id:'guest',name:'Alex',guest:true},
    {id:'guest',name:'ＡＬＥＸ',guest:true},
    {id:'one',name:'Alex',guest:true},
    {id:'other',name:'Alex'},
    {id:'one',name:'Unrelated'},
  ]) {
    const changed={...input,staff:[person],lessons:[{...subject,teachers:[person.id]}]};
    assert.throws(()=>planWeekSheets(changed,source),/teacher|staff|name/i);
  }
  for (const person of [
    {id:'two',name:'Alex'},
    {id:'one',name:' '},
    {id:'one',name:'Unrelated'},
    {id:'one',name:'Alex',guest:true},
  ]) {
    const wrong={...tuesday,staff:[person],lessons:[{...subject,teachers:[person.id]}]};
    assert.throws(()=>planWeekSheets(input,{...source,days:[monday,wrong]}),/teacher|staff|name/i);
  }
  const duplicate={...input,staff:[...staff,{id:'other',name:'  ＡＬＥＸ  '}]};
  assert.throws(()=>planWeekSheets(duplicate,source),/duplicate/);
});

test('A stale version, generic staff projection or changed bell time never becomes a plan week',()=>{
  for (const change of [{planVersion:1},{planVersion:undefined},{date:undefined},{starts:undefined},
    {starts:['06:30',...input.starts.slice(1)]},{days:[monday,monday,tuesday]},
    {days:[monday,{...tuesday,lessons:[{...subject,teachers:['unavailable']}]}]}])
    assert.throws(()=>planWeekSheets(input,{...source,...change}));
});

test('A verified identity can use a harmless spelling variation without splitting the workbook row',()=>{
  const [sheet]=planWeekSheets({...input,staff:[{id:'one',name:'ＡＬＥＸ'}]},source);
  assert.equal(sheet.rows.length,5);
  assert.equal(sheet.rows[1][0],'ＡＬＥＸ');
  assert.match(sheet.rows[1][5],/PE/);
});
