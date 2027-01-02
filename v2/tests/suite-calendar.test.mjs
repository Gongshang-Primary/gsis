import test from 'node:test';
import assert from 'node:assert/strict';
import { calendarFormatter } from '../public/calendar-format.js';
import { today } from '../public/suite-calendar-ui.js';
import { apply, validate, view } from '../server/suite-calendar.mjs';
import { ruleName, rulesFor, snapshot, systemRules } from '../public/suite-calendar-policy.js';

const admin = { role: 'admin' },
  power = { role: 'power' },
  user = { role: 'user' };
const create = () => ({
  years: {
    2027: {
      lanes: ['Assembly'],
      terms: [{ id: crypto.randomUUID(), name: 'Term 1', start: '2027-01-04', end: '2027-03-12' }],
      events: [
        {
          id: crypto.randomUUID(),
          start: '2027-02-01',
          end: '2027-02-01',
          from: '08:00',
          to: '08:30',
          title: 'School assembly',
          lane: 'Assembly',
          venue: 'Hall',
          notes: 'Restricted private note',
          audience: 'Staff',
          parentText: 'Unreleased title',
        },
      ],
    },
  },
});
test('Calendar visible only after publish and never includes private draft notes', () => {
  const d = create(),
    live = structuredClone(d);
  validate(d, {}, admin);
  assert.deepEqual(view(d, user).years, {});
  live.years[2027].published = snapshot(live.years[2027]);
  validate(live, d, power);
  const saved = structuredClone(live);
  saved.years[2027].events[0].title = 'Future';
  validate(saved, live, power);
  const projection = JSON.stringify(view(saved, user));
  assert.match(projection, /School assembly/);
  assert.doesNotMatch(projection, /Future|Restricted|Unreleased/);
});
test('Calendar denies user mutations and privileged setup edits', () => {
  const prior = create();
  assert.throws(() => validate(prior, {}, power), /Administrator/);
  assert.throws(() => validate(prior, {}, user), /editor/);
  assert.throws(() => validate({ years: {} }, prior, admin), /retained/);
  const next = structuredClone(prior);
  next.years[2027].lanes.push('Holiday');
  assert.throws(() => validate(next, prior, power), /Administrator/);
  next.years[2027].published = next.years[2027].events;
  assert.throws(() => validate(next, prior, admin), /current/);
});
test('Calendar guards terms, categories and event fields before committing', () => {
  const d = create();
  for (const invalid of [
    { start: '2027-02-29' },
    { end: '2028-02-02' },
    { from: '10:10' },
    { to: '24:00' },
    { to: '' },
    { lane: 'XXX' },
    { title: '' },
    { audience: 'Staff and parents', parentText: '' },
  ]) {
    const copy = structuredClone(d);
    Object.assign(copy.years[2027].events[0], invalid);
    assert.throws(() => validate(copy, d, power));
  }
  const other = create();
  other.years[2027].terms.push(d.years[2027].terms[0]);
  assert.throws(() => validate(other, d, admin), /overlap/);
  for (const invalid of [{name:' '},{name:'A'.repeat(41)},{name:'A\0B'},{start:''},{end:''},
      {start:'2027-02-29'},{start:'2027-03-14'},{end:'2028-01-02'},{weekZero:'no'}]) {
    const next=structuredClone(d);
    Object.assign(next.years[2027].terms[0],invalid);
    assert.throws(()=>validate(next,d,admin),/term name|both dates|first week/);
  }
});

test('Calendar accepts private proposals, authorises decisions and only copies approved events to draft', async () => {
  const d = create(),
    me = { ...user, email: 'me@gsps.edu.sg' },
    other = { ...user, email: 'other@gsps.edu.sg' };
  const submit = (data, eventRequest, user) => apply({ eventRequest }, data, user);
  const entry = { ...d.years[2027].events[0], title: 'New item', action: 'submit' };
  const pending = submit(d, entry, me);
  const id = pending.requests[0].id;
  assert.equal(pending.requests[0].by, me.email);
  assert.equal(view(pending, me).requests[0].title, 'New item');
  assert.equal(view(pending, other).requests.length, 0);
  assert.throws(() => submit(pending, { action: 'withdraw', id }, other));
  assert.throws(() => submit(pending, { action: 'accept', id, lane: 'Assembly' }, me));
  assert.throws(() => apply(d, pending, power));
  const approved = submit(pending, { action: 'accept', id, lane: 'Assembly' }, power);
  assert.equal(approved.years[2027].events.length, 2);
  assert.equal(approved.requests[0].status, 'Added to draft');
  assert.deepEqual(view(approved, other).years, {});
  assert.throws(() => submit(approved, { action: 'accept', id, lane: 'Assembly' }, admin));
  assert.equal(submit(pending, { action: 'withdraw', id }, me).requests[0].status, 'Withdrawn');
});

test('Calendar supports legacy events, publishes only parent details and hides editor notes', () => {
  const d = create(),
    year = d.years[2027],
    event = year.events[0];
  validate(d, {}, admin);
  event.parentDetails = 'Private draft';
  assert.throws(() => validate(d, {}, admin));
  event.audience = 'Staff and parents';
  event.parentDetails = 'x'.repeat(2001);
  assert.throws(() => validate(d, {}, admin));
  event.parentDetails = 'Gate 3\nBring water.';
  year.published = snapshot(year);
  validate(d, {}, admin);
  assert.equal(view(d, user).years[2027].events[0].parentDetails, event.parentDetails);
  assert.equal(view(d, user).years[2027].events[0].notes, undefined);
  event.parentDetails = '';
  assert.equal(snapshot(year).events[0].parentDetails, undefined);
});

function configured() {
  const state = create(),
    year = state.years[2027];
  year.dayNotes = { '2027-03-02': 'Hall unavailable', '2027-03-03': 'Assembly on the field' };
  year.shifts = [
    {
      lane: 'Assembly',
      first: 'PM(i)',
      second: 'PM(ii)',
      schedule: {
        1: { from: '12:30', to: '13:30', secondFrom: '13:30', secondTo: '14:30' },
        7: { secondFrom: '14:00', secondTo: '15:00' },
      },
    },
  ];
  year.glossary = [
    { id: crypto.randomUUID(), tag: 'EL', meaning: 'English Language', active: true },
    { id: crypto.randomUUID(), tag: 'OLD', meaning: 'Retired abbreviation', active: false },
  ];
  year.ramadan = { start: '2027-02-08', end: '2027-03-09' };
  year.formatting = [
    ...systemRules(),
    ...[
      ['tag', 'EL'],
      ['title', 'assembly'],
      ['lane', 'Assembly'],
      ['date', '2027-02-01|2027-02-04'],
    ].map(([type, value]) => ({
      id: crypto.randomUUID(),
      type,
      value,
      fill: '#123ABC',
      text: '',
      border: '#99AAbB',
      active: type !== 'title',
      notes: 'Private rule note',
    })),
  ];
  Object.assign(year.events[0], { tag: 'EL', shift: 'BOTH' });
  return state;
}
test('Published school calendar includes dates with no events, active tags, shifts and ordered styles only', () => {
  const state = configured(),
    year = state.years[2027];
  validate(state, {}, admin);
  assert.deepEqual(view(state, user).years, {});
  year.published = snapshot(year);
  validate(state, {}, admin);
  year.dayNotes['2027-03-02'] = 'Draft change';
  year.shifts[0].schedule[1].from = '12:00';
  year.glossary[0].meaning = 'Draft glossary';
  year.formatting[8].fill = '#778899';
  const visible = view(state, user).years[2027];
  assert.deepEqual(visible, year.published);
  assert.equal(visible.dayNotes['2027-03-02'], 'Hall unavailable');
  assert.equal(visible.shifts[0].schedule[1].from, '12:30');
  assert.equal(visible.events[0].shift, 'BOTH');
  assert.equal(visible.events[0].tag, 'EL');
  assert.equal(visible.glossary.length, 1);
  assert.equal(visible.formatting[8].fill, '#123ABC');
  assert.equal(visible.formatting.length, 11);
  assert.deepEqual(visible.ramadan, year.ramadan);
  assert.doesNotMatch(JSON.stringify(visible), /Draft|Private rule note|Retired|Restricted/);
  assert.equal(view(state, power).years[2027].dayNotes['2027-03-02'], 'Draft change');
});

test('Only administrators can change daily notes and setup. Editors may use existing shifts and tags', () => {
  const state = configured();
  for (const key of ['dayNotes', 'glossary', 'shifts', 'formatting', 'ramadan']) {
    const edit = structuredClone(state);
    if (key === 'dayNotes') edit.years[2027].dayNotes['2027-03-02'] = 'New note';
    if (key === 'glossary') edit.years[2027].glossary[0].meaning = 'EL Department';
    if (key === 'shifts') edit.years[2027].shifts[0].second = 'Group B';
    if (key === 'formatting') edit.years[2027].formatting.reverse();
    if (key === 'ramadan') delete edit.years[2027].ramadan;
    validate(edit, state, admin);
    assert.throws(() => validate(edit, state, power), /Administrator/);
    assert.throws(() => validate(edit, state, user), /editor/);
  }
  const edit = structuredClone(state);
  Object.assign(edit.years[2027].events[0], { tag: 'el', shift: 'PM_II' });
  edit.years[2027].published = snapshot(edit.years[2027]);
  validate(edit, state, power);
  const stale = structuredClone(edit);
  stale.years[2027].published.dayNotes['2027-03-02'] = 'Unreviewed note';
  assert.throws(() => validate(stale, edit, power), /current year draft/);
});
test('Planning dates, shift schedules and split event labels are checked before saving', () => {
  const state = configured();
  for (const change of [
    (y) => (y.dayNotes = { '2027-02-29': 'Wrong date' }),
    (y) => (y.dayNotes = { '2028-01-01': 'Wrong year' }),
    (y) => (y.dayNotes = { '2027-01-01': 'x'.repeat(2001) }),
    (y) => (y.dayNotes = { '2027-01-01': '' }),
    (y) => (y.dayNotes = []),
    (y) => (y.shifts[0].lane = 'Missing'),
    (y) => y.shifts.push({ ...y.shifts[0] }),
    (y) => (y.shifts[0].first = 'pm(ii)'),
    (y) => (y.shifts[0].first = ''),
    (y) => (y.shifts[0].schedule[0] = { from: '11:00', to: '13:00' }),
    (y) => (y.shifts[0].schedule[1].from = '13:30'),
    (y) => delete y.shifts[0].schedule[7].secondTo,
    (y) => (y.shifts[0].schedule[1].from = '25:00'),
    (y) => (y.shifts[0].schedule[1].notes = 'Unexpected field'),
    (y) => (y.events[0].shift = 'A'),
    (y) => delete y.shifts,
  ]) {
    const edit = structuredClone(state);
    change(edit.years[2027]);
    assert.throws(() => validate(edit, state, admin), String(change));
  }
  const edit = structuredClone(state);
  delete edit.years[2027].shifts;
  delete edit.years[2027].events[0].shift;
  delete edit.years[2027].dayNotes['2027-03-03'];
  validate(edit, state, admin);
});
test('Tags are unique and active when first assigned. Existing references survive retirement', () => {
  const state = configured();
  const retired = structuredClone(state);
  retired.years[2027].glossary[0].active = false;
  validate(retired, state, admin);
  const next = structuredClone(retired);
  next.years[2027].events[0].title = 'New title';
  validate(next, retired, power);
  next.years[2027].events.push({ ...next.years[2027].events[0], id: crypto.randomUUID() });
  assert.throws(() => validate(next, retired, power), /active glossary/);
  for (const change of [
    (y) => (y.glossary[0].tag = 'English'),
    (y) => y.glossary.push({ ...y.glossary[0], id: crypto.randomUUID(), tag: 'el' }),
    (y) => y.glossary.push({ ...y.glossary[0], id: crypto.randomUUID(), tag: '[ABC]' }),
    (y) => y.glossary.shift(),
    (y) => (y.events[0].tag = 'UNKNOWN'),
    (y) => (y.events[0].tag = 'OLD'),
    (y) => (y.formatting[8].value = 'OLD'),
    (y) => (y.formatting[8].value = 'UNKNOWN'),
  ]) {
    const edit = structuredClone(state);
    change(edit.years[2027]);
    assert.throws(() => validate(edit, state, admin), String(change));
  }
});
test('Invalid rule names, duplicate identifiers, unsafe colours and invalid conditions are rejected', () => {
  const state = configured();
  for (const change of [
    (y) => (y.formatting[0].name = '  '),
    (y) => (y.formatting[0].name = 'x'.repeat(101)),
    (y) => (y.formatting[0].id = 'SYS_UNKNOWN'),
    (y) => (y.formatting[0].value = 'invalid today'),
    (y) => (y.formatting[0].active = 'false'),
    (y) => y.formatting.push({ ...y.formatting[0] }),
    (y) => (y.formatting[8].fill = 'url(https://example.com)'),
    (y) => (y.formatting[8].text = '#FFFF'),
    (y) => (y.formatting[8].type = 'today'),
    (y) => (y.formatting[10].value = 'Missing'),
    (y) => (y.formatting[11].value = '2027-02-04|2027-02-01'),
    (y) => (y.ramadan.end = '2028-02-01'),
    (y) => (y.ramadan.start = '2027-03-20'),
  ]) {
    const edit = structuredClone(state);
    change(edit.years[2027]);
    assert.throws(() => validate(edit, state, admin), String(change));
  }
});
test('Only an accepting editor assigns a shift and tag to a proposed event', () => {
  const state = configured(),
    event = state.years[2027].events[0];
  const pending = apply({ eventRequest: { ...event, action: 'submit', tag: 'INVALID' } }, state, {
    role: 'user',
    email: 'staff@gsps.edu.sg',
  });
  assert.equal(pending.requests[0].tag, undefined);
  const accept = { action: 'accept', id: pending.requests[0].id, lane: 'Assembly', tag: 'EL', shift: 'PM_I' };
  assert.throws(() => apply({ eventRequest: { ...accept, tag: 'OLD' } }, pending, power), /active glossary/);
  assert.throws(() => apply({ eventRequest: { ...accept, shift: 'A' } }, pending, power), /valid shift/);
  const result = apply({ eventRequest: accept }, pending, power);
  assert.equal(result.years[2027].events.at(-1).tag, 'EL');
  assert.equal(result.years[2027].events.at(-1).shift, 'PM_I');
  assert.equal(result.years[2027].events.length, 2);
});

test('Publish controls teacher visibility separately from drafts and Google sync', async () => {
  const { feed } = await import('../public/suite-calendar-google.js');
  const draft = create();
  const year = draft.years[2027];
  const item = year.events[0];
  year.events.push(
    { ...item, id: crypto.randomUUID(), hidden: true, title: 'Hidden' },
    { ...item, id: crypto.randomUUID(), audience: 'Staff and parents', parentText: 'Parent event' },
  );
  draft.years[2028] = { terms: [], lanes: ['Day'], events: [] };
  draft.lastSync = { school: { year: '2027', completed: 1 } };
  const show = { publishYear: '2027', visible: true };
  const hide = { ...show, visible: false };
  const published = apply(show, draft, power);
  assert.equal(draft.years[2027].published, undefined);
  assert.deepEqual(published.years[2028], draft.years[2028]);
  assert.equal(view(published, user).years[2027].events.length, 2);
  assert.doesNotMatch(JSON.stringify(view(published, user).years), /Hidden|Restricted/);
  const edited = structuredClone(published);
  edited.years[2027].events[0].title = 'Further draft changes';
  const saved = apply(edited, published, power);
  assert.equal(view(saved, user).years[2027].events[0].title, 'School assembly');
  const hidden = apply(hide, saved, admin);
  assert.deepEqual(view(hidden, user).years, {});
  assert.equal(view(hidden, power).years[2027].events[0].title, 'Further draft changes');
  assert.deepEqual(hidden.years[2027].published, published.years[2027].published);
  for (const target of ['parent', 'school'])
    assert.deepEqual(feed(hidden.years[2027].published, target, '2027'), feed(published.years[2027].published, target, '2027'));
  const legacy = structuredClone(published);
  delete legacy.years[2027].visible;
  assert.deepEqual(view(legacy, user), view(published, user));
  const republished = apply(show, hidden, admin);
  assert.equal(view(republished, user).years[2027].events[0].title, 'Further draft changes');
  assert.deepEqual(republished.lastSync, draft.lastSync);
  assert.equal(republished.sync, undefined);
});

test('Staff visibility cannot be forged through ordinary saves or bypass an active sync lock', () => {
  const draft = create();
  const show = { publishYear: '2027', visible: true };
  const hide = { ...show, visible: false };
  const published = apply(show, draft, power);
  for (const cmd of [show, hide]) assert.throws(() => apply(cmd, published, user), /editor/);
  assert.throws(() => apply({ ...show, visible: 'false' }, draft, admin), /staff/);
  assert.throws(() => apply({ ...show, years: {} }, draft, admin), /publication/);
  assert.throws(() => apply({ ...show, publishYear: '2026' }, draft, admin), /saved year/);
  assert.throws(() => apply(hide, draft, admin), /not published/);
  const forged = structuredClone(draft);
  forged.years[2027].published = snapshot(forged.years[2027]);
  assert.throws(() => apply(forged, draft, admin), /Publish year/);
  const hidden = apply(hide, published, admin);
  const unhide = structuredClone(hidden);
  delete unhide.years[2027].visible;
  assert.throws(() => apply(unhide, hidden, power), /Publish year/);
  hidden.sync = { year: '2027', expires: Date.now() + 60000 };
  hidden.years[2027].events[0].title = 'New draft';
  assert.throws(() => apply(show, hidden, admin), /sync in progress/);
});

test('The editable calendar defaults match the requested order, conditions and colours',()=>{
  const year=create().years[2027];
  const rules=rulesFor(year);
  assert.deepEqual(rules.map(r=>[r.name,r.type,r.value,r.fill,r.text,r.border]),[
    ['Today','today','','','','#F28C28'],
    ['PSLE','tag','PSLE','#D9EAD3','#245B35',''],
    ['Holiday (both School and Public)','tag','hol','#FCCCFF','',''],
    ['Celebrations','tag','celeb','#96EF4D','',''],
    ['Home-Based Learning','tag','HBL','#CCE6FF','',''],
    ['Protect Time','tag','pvt','#C5D2DD','',''],
    ['Weekend','weekend','','#DEDEDE','',''],
    ['Ramadan','ramadan','','#E9DDF5','#5B347D',''],
  ]);
  rules[0].active=false;
  assert.equal(rulesFor(year)[0].active,true);
});

test('Admin can edit, disable and remove all defaults without exposing names or restoring removed rules',()=>{
  const state=configured();
  const changed=structuredClone(state);
  const year=changed.years[2027];
  for(const r of year.formatting){
    r.name='Private description';
    r.border='#AA1100';
    r.notes='Internal note';
  }
  year.formatting[1].active=false;
  year.formatting.reverse();
  validate(changed,state,admin);
  assert.throws(()=>validate(changed,state,power),/Administrator/);
  const reloaded=JSON.parse(JSON.stringify(changed));
  assert.deepEqual(rulesFor(reloaded.years[2027]),year.formatting);
  assert.doesNotMatch(JSON.stringify(snapshot(year)),/Private description|Internal note/);
  const empty=structuredClone(changed);
  empty.years[2027].formatting=[];
  validate(empty,changed,admin);
  assert.deepEqual(rulesFor(snapshot(empty.years[2027])),[]);
});

test('Only the exact legacy draft quartet upgrades. Named or reordered saved rules stay intact',()=>{
  const defaults=systemRules();
  const quartet=[0,7,1,6].map(i=>defaults[i]);
  const legacy=quartet.map(({name,...entry})=>entry);
  const old=structuredClone(legacy);
  assert.deepEqual(rulesFor({formatting:legacy}),defaults);
  assert.deepEqual(legacy,old);
  assert.equal(ruleName(legacy[1]),'Ramadan');
  for(const rules of [quartet,legacy.slice(0,3),[...legacy].reverse(),
    [...legacy,configured().years[2027].formatting.at(-1)],
    [{...legacy[0],active:false},...legacy.slice(1)]])
    assert.deepEqual(rulesFor({formatting:rules}).map(({name,...r})=>r),rules.map(({name,...r})=>r));
  assert.equal(rulesFor(snapshot({...create().years[2027],formatting:quartet})).length,4);
});

test('Today honours colour priority on screen while retaining the ordinary style for print',()=>{
  const [todayRule,psle]=systemRules();
  const screen={...todayRule,fill:'#010203',text:'#040506'};
  function colours(formatting) {
    const variables={};
    const style={setProperty(key,value){variables[key]=value;}};
    calendarFormatter({formatting}).day({style,classList:{add(){}}},today(),[{tag:'psle'}]);
    assert.equal(style.backgroundColor,psle.fill);
    assert.equal(style.color,psle.text);
    return variables;
  }
  assert.deepEqual(colours([screen,psle]),{
    '--calendar-today':screen.border,'--calendar-today-fill':screen.fill,'--calendar-today-text':screen.text,
  });
  assert.deepEqual(colours([psle,screen]),{'--calendar-today':screen.border});
  assert.deepEqual(colours([{...screen,active:false},psle]),{});
});

test('Staff propose a complete recurring event with review before draft and publication', () => {
  const staff = { role: 'user', email: 'staff@example.test' };
  const reviewer = { role: 'power', email: 'reviewer@example.test' };
  const state = configured();
  const year = state.years[2027];
  year.published = snapshot(year);
  const event = {
    action: 'submit', start: '2027-02-01', end: '2027-02-01', from: '07:30', to: '08:30',
    title: 'Suggested assembly', venue: 'Hall', description: 'Bring a pen.', lane: 'Assembly',
    audience: 'Staff and parents', parentText: 'Assembly', parentDetails: 'Gate 1',
    tag: 'EL', shift: 'PM_I', recurrence: { start: '2027-02-01', frequency: 'weekly', interval: 1, count: 2 },
    id: 'fake', status: 'Approved', createdBy: 'fake', by: 'fake', lastEditedBy: 'fake', hidden: false,
  };
  const submit = changes => apply({ eventRequest: { ...event, ...changes } }, state, staff);
  for (const invalid of [{ lane: 'Other' }, { tag: 'OLD' }, { shift: 'X' }, { hidden: 'true' },
    { description: 'x'.repeat(2001) }, { recurrence: false }, { recurrence: { ...event.recurrence, count: -1 } },
    { recurrence: { ...event.recurrence, frequency: 'daily' } }, { parentText: '' }]) {
    assert.throws(() => submit(invalid), JSON.stringify(invalid));
  }
  const pending = submit({});
  const request = pending.requests[0];
  assert.equal(request.status, 'Pending');
  assert.notEqual(request.id, event.id);
  assert.equal(request.by, staff.email);
  assert.equal(request.createdBy, undefined);
  assert.equal(request.lastEditedBy, undefined);
  assert.deepEqual(pending.years, state.years);
  assert.deepEqual(view(pending, user).requests, []);
  assert.equal(view(pending, staff).calendars, undefined);
  assert.ok(view(pending, { role: 'parent-cal' }).calendars);
  const accept = { eventRequest: { action: 'accept', id: request.id } };
  assert.throws(() => apply(accept, pending, staff), /editor/);
  assert.throws(() => apply({ publishYear: '2027', visible: true }, pending, staff), /editor/);
  const changed = structuredClone(pending);
  changed.years[2027].laneSchedule = { Assembly: { 2: { from: '', to: '' } } };
  assert.throws(() => apply(accept, changed, reviewer), /unavailable/);
  const accepted = apply(accept, pending, reviewer);
  const proposed = accepted.years[2027].events.slice(1);
  assert.deepEqual(proposed.map(e => e.start), ['2027-02-01', '2027-02-08']);
  for (const added of proposed) {
    for (const key of ['title', 'venue', 'description', 'lane', 'tag', 'shift', 'audience', 'parentText',
      'parentDetails', 'recurrence', 'from', 'to', 'hidden']) assert.deepEqual(added[key], event[key]);
    assert.equal(added.createdBy, staff.email);
    assert.equal(added.lastEditedBy, reviewer.email);
  }
  assert.deepEqual(accepted.years[2027].published, year.published);
  assert.equal(view(accepted, staff).years[2027].events.length, 1);
});

test('Draft attribution is server owned, preserves legacy unknowns and stays private on publication', () => {
  const creator = { role: 'admin', email: 'creator@example.test' };
  const editor = { role: 'power', email: 'editor@example.test' };
  const state = create();
  const next = structuredClone(state);
  next.years[2027].events.push({ ...next.years[2027].events[0], id: crypto.randomUUID(), createdBy: 'fake' });
  const saved = apply(next, state, creator);
  const first = saved.years[2027].events[1];
  assert.equal(first.createdBy, creator.email);
  assert.equal(first.lastEditedBy, creator.email);
  const edit = structuredClone(saved);
  for (const e of edit.years[2027].events) Object.assign(e, { createdBy: 'fake', lastEditedBy: 'fake' });
  edit.years[2027].events[0].title = 'Old event changed';
  const updated = apply(edit, saved, editor);
  assert.equal(updated.years[2027].events[0].createdBy, undefined);
  assert.equal(updated.years[2027].events[0].lastEditedBy, editor.email);
  assert.deepEqual(updated.years[2027].events[1], first);
  edit.years[2027].events[1].title = 'New event changed';
  const revised = apply(edit, updated, editor);
  assert.equal(revised.years[2027].events[1].createdBy, creator.email);
  assert.equal(revised.years[2027].events[1].lastEditedBy, editor.email);
  const published = apply({ publishYear: '2027', visible: true }, revised, editor);
  for (const projection of [published.years[2027].published, view(published, user), view(published, { role: 'parent-cal' })])
    assert.doesNotMatch(JSON.stringify(projection), /createdBy|lastEditedBy|example\.test/);
});

test('A missing, unpublished or withheld year gives staff the same private default without exposing the draft',()=>{
  const author={role:'user',email:'author@example.test'};
  const proposal={action:'submit',start:'2027-01-04',end:'2027-01-04',
    from:'',to:'',venue:'',title:'Suggestion',lane:'Day'};
  const working={years:{2027:{events:[],terms:[],lanes:['Private category']}}};
  const visible=apply({publishYear:'2027',visible:true},working,admin);
  const withheld=apply({publishYear:'2027',visible:false},visible,admin);
  for (const state of [{},working,withheld]) {
    const pending=apply({eventRequest:proposal},state,author);
    const projected=view(pending,author);
    assert.deepEqual(projected.years,{});
    assert.equal(projected.requests[0].hidden,true);
    assert.doesNotMatch(JSON.stringify(projected),/Private category/);
  }
  const after=apply({eventRequest:{...proposal,lane:'Private category'}},visible,author);
  assert.equal(after.requests[0].hidden,false);
  const reviewer={role:'power',email:'editor@example.test'};
  for (const [year,hidden] of [[working,true],[visible,false],[withheld,false]]) {
    const response=apply({eventRequest:{...proposal,lane:'Private category'}},year,reviewer);
    assert.equal(response.requests[0].hidden,hidden);
    assert.deepEqual(response.years,year.years);
  }
});

test('Publication honours the explicit or default proposal visibility without bypassing review',()=>{
  const author={role:'user',email:'author@example.test'};
  const reviewer={role:'power',email:'editor@example.test'};
  const proposal={action:'submit',start:'2027-01-04',end:'2027-01-04',
    from:'',to:'',venue:'',title:'Proposal',lane:'Day',
    recurrence:{start:'2027-01-04',frequency:'weekly',interval:1,count:2}};
  const initial={years:{2027:{lanes:['Day'],terms:[],events:[]}}};
  for (const published of [false,true]) for (const choice of [undefined,false,true]) {
    const source=published ? apply({publishYear:'2027',visible:true},initial,admin) : initial;
    const expected=choice ?? !published;
    const pending=apply({eventRequest:{...proposal,hidden:choice}},source,author);
    assert.equal(pending.requests[0].hidden,expected);
    assert.deepEqual(pending.years,source.years);
    const decision={eventRequest:{action:'accept',id:pending.requests[0].id,hidden:!expected}};
    assert.throws(()=>apply(decision,pending,author),/editor/);
    const approved=apply(decision,pending,reviewer);
    assert.deepEqual(approved.years[2027].events.map(row=>row.hidden),[expected,expected]);
    assert.deepEqual(approved.years[2027].published,source.years[2027].published);
    assert.equal(view(approved,author).years[2027]?.events.length ?? 0,0);
    const released=apply({publishYear:'2027',visible:true},approved,reviewer);
    assert.equal(view(released,author).years[2027].events.length,expected ? 0 : 2);
  }
});

test('Legacy requests without a recorded choice use the reviewed draft default and leave their submission intact',()=>{
  const state=create(), previous={id:crypto.randomUUID(),status:'Pending',by:'author@example.test',
    start:'2027-01-04',end:'2027-01-04',from:'',to:'',venue:'',title:'Earlier suggestion'};
  state.requests=[previous];
  const decision={eventRequest:{action:'accept',id:previous.id,lane:'Assembly'}};
  const approved=apply(decision,state,power);
  assert.equal(approved.years[2027].events.at(-1).hidden,true);
  assert.equal(Object.hasOwn(approved.requests[0],'hidden'),false);
  assert.equal(previous.status,'Pending');
  const published=apply({publishYear:'2027',visible:true},state,admin);
  const later=apply(decision,published,power);
  assert.equal(later.years[2027].events.at(-1).hidden,false);
  assert.equal(Object.hasOwn(later.requests[0],'hidden'),false);
});
