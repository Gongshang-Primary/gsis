import assert from 'node:assert/strict';
import test from 'node:test';
import { editOccurrences } from '../public/calendar-series.js';
import { importDraft, eventNotes, editedNotes, workbookEvent } from '../public/calendar-import.js';
import { calendarDays } from '../public/suite-calendar-grid.js';
import { feed } from '../public/suite-calendar-google.js';
import { apply, view } from '../server/suite-calendar.mjs';

const blank = { lanes: ['Day', 'After School'], events: [], terms: [] };
const source = {
  year: '2027',
  terms: [{ name: 'T1', start: '2027-01-01', end: '2027-03-14', weekZero: true }],
  ramadan: { start: '2027-02-08', end: '2027-03-09' },
  dayNotes: { '2027-01-04': 'First day' },
  glossary: [{ tag: 'ART', meaning: 'Art events' }],
  published: { events: [] },
  events: [
    { sourceId: '1', title: 'T1W1', start: '2027-01-04', end: '2027-01-10', lane: 'Day' },
    { sourceId: '2', title: 'Art fair', start: '2027-01-07', lane: 'After School', tag: 'ART', shift: 'BOTH',
      from: '14:00', to: '17:00', parent: true, parentText: 'Art show', parentDetails: 'Bring a bag',
      notes: 'Private note', venue: 'Staff room', by: 'private@example.test' },
    { sourceId: '3', title: 'Unconfirmed', start: '2027-01-08', lane: 'Day', hidden: true,
      parent: true, parentText: 'Do not show' },
  ],
};
const prepare = (data = source, parents = false) => importDraft('2027', blank, JSON.stringify(data), parents);
const admin = { role: 'admin' };
const reader = { role: 'user' };

test('one import preserves the term grid, day notes and split shifts without publishing', () => {
  const entry = prepare();
  const days = calendarDays('2027', entry);
  assert.equal(days.get('2027-01-03').week, 'W0');
  assert.equal(days.get('2027-01-04').week, 'W1 Odd');
  assert.equal(days.get('2027-03-14').week, 'W10 Even');
  assert.equal(days.get('2027-03-15').week, '');
  assert.equal(days.get('2027-01-10').events.length, 1);
  assert.equal(entry.shifts[0].second, 'PM(ii)');
  assert.deepEqual(entry.dayNotes, source.dayNotes);
  assert.equal(entry.published, undefined);
  assert.ok(entry.events.every(e => e.audience === 'Staff' && !e.parentText && !e.parentDetails));
  const draft = apply({ years: { 2027: entry } }, {}, admin);
  assert.deepEqual(view(draft, reader).years, {});
  assert.throws(() => apply(draft, {}, { role: 'power' }), /Administrator/);
  assert.equal(blank.events.length, 0);
});

test('only opted in parent fields reach the published snapshot and hidden events stay private', () => {
  const entry = prepare(source, true);
  assert.equal(entry.events[2].hidden, true);
  assert.equal(entry.events[2].audience, 'Staff');
  assert.doesNotMatch(JSON.stringify(entry), /private@example|Do not show/);
  const draft = apply({ years: { 2027: entry } }, {}, admin);
  const seen = view(apply({ publishYear: '2027', visible: true }, draft, admin), reader);
  assert.equal(seen.years[2027].events.length, 2);
  assert.equal(seen.years[2027].events[1].parentDetails, 'Bring a bag');
  const parent = feed(seen.years[2027], 'parent', '2027');
  assert.equal(parent.length, 1);
  assert.equal(parent[0].location, '');
  assert.equal(parent[0].description, 'Bring a bag');
  assert.equal(feed(seen.years[2027], 'school', '2027')[1].location, 'Staff room');
  assert.doesNotMatch(JSON.stringify(parent), /Staff room|Art fair|Private note/);
  assert.doesNotMatch(JSON.stringify(seen), /Unconfirmed|Private note|sourceId/);
});

test('rejects repeat imports, overlapping terms, wrong years and invalid rows before staging', () => {
  const json = JSON.stringify(source);
  assert.throws(() => importDraft('2027', prepare(), json), /empty/);
  assert.throws(() => importDraft('2027', { ...blank, published: blank }, json), /empty/);
  assert.throws(() => importDraft('2028', blank, json), /2028/);
  assert.throws(() => prepare({ ...source, terms: source.terms.concat(source.terms) }), /overlapping/);
  for (const bad of [
    { sourceId: '1' }, { start: '2027-02-29' }, { lane: 'Unknown' }, { from: '19:00' },
    { hidden: 'true' }, { parentText: '' }, { tag: 'missing' }, { shift: 'unknown' },
  ]) {
    const next = structuredClone(source);
    Object.assign(next.events[1], bad);
    assert.throws(() => prepare(next, true), /Event 2/);
  }
  assert.equal(blank.events.length, 0);
});

test('Planning year import rejects dates outside the configured category schedule before staging', () => {
  const year = {...blank, lanes:['Assembly']};
  const json = JSON.stringify({year:'2027', events:[
    {sourceId:'one',start:'2027-01-05',title:'Briefing',lane:'Assembly'},
  ]});
  assert.throws(()=>importDraft('2027',year,json), /Assembly is unavailable on 2027-01-05/);
  assert.equal(importDraft('2027',{...year,laneSchedule:{Assembly:null}},json).events.length,1);
});

test('Excel checks the saved tag, split shift and text before offering a draft', () => {
  const year = prepare(source,true);
  const original = year.events[1];
  const fields = {...original,shift:'PM(i) + PM(ii)'};
  year.glossary[0].active = false;
  assert.deepEqual(workbookEvent(year,fields,original),original);
  assert.throws(()=>workbookEvent(year,fields), /active glossary tag/);
  for (const bad of [
    {shift:'Unknown'}, {tag:'Unknown'}, {venue:'a'.repeat(161)}, {title:' '},
    {from:'23:65',to:'25:00'}, {audience:'Parents'}, {notes:'Invalid\0note'},
  ]) assert.throws(()=>workbookEvent(year,{...fields,...bad},original));
  assert.equal(original.shift,'BOTH');
});

test('Calendar keeps legacy year markers private and preserves editor text and metadata', () => {
  const marker = '[[GSPS_YEAR_STRUCTURE:TERM_WEEK:T1W1]]';
  const instruction = 'Generated automatically from Year Setup. Rerun the term/vacation generator to update this event.';
  const header = marker + '\r\n' + instruction;
  const notes = header + '\r\nBring folders\nMeet at reception';
  const entry = prepare({ ...source, events: [{ ...source.events[0], notes }] });
  const [event] = entry.events;
  assert.equal(event.notes, notes);
  assert.equal(eventNotes(event), 'Bring folders\nMeet at reception');
  assert.equal(editedNotes(event, eventNotes(event)), notes);
  assert.equal(editedNotes(event, 'Updated'), header + '\nUpdated');
  assert.equal(editedNotes(event, ''), header);
  assert.equal(eventNotes({ notes: header }), '');
  assert.equal(eventNotes({ notes: '[[GSPS_YEAR_STRUCTURE:VACATION:V1]]' }), '');
  assert.equal(eventNotes({ notes: marker + '\nKeep this message' }), 'Keep this message');
  for (const text of [instruction, 'Read ' + marker, '[[OTHER:term]]', 'Generated automatically from Year Setup.']) {
    assert.equal(eventNotes({ notes: text }), text);
  }
  assert.equal(editedNotes(undefined, 'New note'), 'New note');
});

test('converting and extending imported events keeps venues private across publication', () => {
  const entry = prepare(source, true);
  const row = entry.events[1];
  const { id, staffVenueOnly, ...fields } = row;
  const rule = { start: row.start, frequency: 'weekly', interval: 1, count: 2 };
  let events = editOccurrences([row], '2027', row, fields, rule);
  for (const count of [2, 3]) {
    if (count === 3) events = editOccurrences(events, '2027', events[0], fields, { ...rule, count });
    assert.equal(events.length, count);
    assert.equal(events[0].id, id);
    const draft = apply({ years: { 2027: { ...entry, events } } }, {}, admin);
    const year = view(apply({ publishYear: '2027', visible: true }, draft, admin), reader).years[2027];
    assert.deepEqual(feed(year, 'school', '2027').map(e => e.location), Array(count).fill('Staff room'));
    assert.deepEqual(feed(year, 'parent', '2027').map(e => e.location), Array(count).fill(''));
  }
});
