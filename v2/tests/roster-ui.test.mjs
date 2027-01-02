import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { initialPage, pages } from '../public/roster-home.js';
import { focusIncomingRequest, myReliefDuties } from '../public/roster-exchange.js';
import { updateChoice, summariseRange, openingChanges, readOpeningPaste, dutyRange, availability, availabilityPeriods, meetingAvailability } from '../public/roster-tools.js';
import { timetable, weeklyGrid } from '../public/roster-timetable.js';
import { staplerSnapshot } from '../public/suite-stapler.js';
import { emptyDay, display, schedule, run, inspectCapacity, publishedCounts } from '../public/suite-roster-policy.js';
import { calculateQuotas, quotaInputs, openingCap } from '../public/roster-quota.js';
import { quotaPreview } from '../public/suite-quota.js';
import { copyPreview } from '../public/suite-roster-copy.js';
import { buildBaseline } from '../public/roster-import.js';
import { validateCustomInstructions, directions } from '../public/roster-notices.js';
import { directionNotices } from '../server/wa-roster.mjs';
import { snapshotTemplates, mergeTemplates, templateFor } from '../server/wa-catalog.mjs';
import { setupDispatch, ownDuties, changeNotices } from '../server/wa.mjs';
import { setupAcknowledgements, carryAcknowledgements, publishedRules } from '../server/suite-roster-ack.mjs';

const date = '2027-01-04';
test('direct links load a matching incoming peer request only on its own date', () => {
  const location = new URL('https://roster.test/?date=' + date + '&peerRequest=first#myReliefDuties');
  const ctx = {
    user:{role:'user'},
    exchange:{[date]:{requests:[{id:'first',incoming:true,status:'pending'},{id:'second',incoming:false,status:'pending'}]}},
  };
  const state = {};
  assert.equal(initialPage(location,ctx,date,state), 'Lesson cover');
  assert.deepEqual(state, {date,requests:true,focusRequestId:'first'});
  const actions = [];
  const records = new Map(['other','first','second'].map(id => [
    {id,incoming:id!=='second',status:'pending'},
    {scrollIntoView:()=>actions.push('scroll '+id),focus:()=>actions.push('focus '+id)},
  ]));
  focusIncomingRequest(records,state,date);
  focusIncomingRequest(records,state,date);
  focusIncomingRequest(records,{date,focusRequestId:'second'},date);
  focusIncomingRequest(records,{date,focusRequestId:'other'},'2027-01-05');
  assert.deepEqual(actions,['scroll first','focus first']);
  assert.equal(initialPage(location,ctx,'2027-01-05',{}), 'Duties');
  for (const status of ['withdrawn','expired','accepted','declined',undefined]) {
    ctx.exchange[date].requests[0].status=status;
    assert.equal(initialPage(location,ctx,date,state),'Duties');
    assert.equal(state.unavailableRequest,true);
    assert.equal(state.focusRequestId,undefined);
  }
  location.searchParams.delete('date');
  assert.equal(initialPage(location,ctx,date,{}),'Duties');
  location.searchParams.set('date',date);
  location.searchParams.set('peerRequest','second');
  assert.equal(initialPage(location,ctx,date,{}), 'Duties');
  location.hash = 'Custom%20Notifications';
  assert.equal(initialPage(location,ctx,date,{}), 'Home');
  ctx.user.role = 'admin';
  assert.equal(initialPage(location,ctx,date,{}), 'Custom Notifications');
  assert.equal(initialPage(new URL('https://roster.test/'),ctx,date,{}), 'Home');
});

test('legacy message links retain their destinations without granting restricted tasks', () => {
  const ctx = { user:{role:'admin'} };
  for (const [hash, expected] of Object.entries({
    whatsappInbox:'WhatsApp Inbox', inbox:'WhatsApp Inbox', dailyNotify:'Notify',
    reportAbsence:'Report', myReliefDuties:'Duties', whatsappReadiness:'Home',
  })) {
    const link = new URL('https://roster.test/?date=' + date + '#' + hash);
    assert.equal(initialPage(link,ctx,date,{}),expected);
  }
  assert.ok(!pages(false,false,false).some(task=>['WhatsApp Inbox','Notify'].includes(task.key)));
});

function fixture() {
  const day = emptyDay(date);
  day.staff = ['teacherA','teacherB','teacherC'].map(id => ({
    id, name: id.slice(-1), group:'EO', available:'1-12', quota:'4', annual:'',
  }));
  day.lessons = [
    { id:'lessonA', className:'4A', subject:'MA', periods:'2-4', teachers:['teacherA'] },
    { id:'lessonB', className:'4B', subject:'MA', periods:'2', teachers:['teacherB'] },
  ];
  day.absences = [{ id:'absenceA', staff:'teacherA', periods:'2-4', note:'Private' }];
  return day;
}

// Exercise the real controls in Node. Capture the nodes and their actions
// without the spreadsheet, printing or a browser session.
function controls(t) {
  const nodes = [];
  // These controls are detached. The browser suite measures the rendered scrollbar.
  function createElement(tag) {
    const node = {
      tag, children:[], attrs:{}, classList:{add(){},remove(){}}, style:{removeProperty(){},setProperty(){}},
      createTHead(){return createElement('thead');},
      createTBody(){return createElement('tbody');},
      get cells(){return this.children.filter(n=>n.tag==='th' || n.tag==='td');},
      insertRow(){return createElement('tr');},
      insertCell(){return createElement('td');},
      prepend(child){
        this.children.unshift(child);
        Object.defineProperty(child,'parentElement',{value:this,configurable:true});
      },
      contains(child){return this.children.includes(child);},
      remove(){delete this.parentElement;},
      setAttribute(k,v){this.attrs[k]=v;}, hasAttribute(k){return k in this.attrs;},
      append(...children){this.children.push(...children);}, add(child){this.append(child);},
      replaceChildren(...children){this.children=children;},
      addEventListener(){}, removeEventListener(){}, before(){}, after(){}, querySelector(){return null;},
    };
    nodes.push(node);
    return node;
  }
  globalThis.document = {createElement};
  globalThis.window = new EventTarget();
  globalThis.ResizeObserver = class { observe(){} disconnect(){} };
  globalThis.cancelAnimationFrame = () => {};
  globalThis.Option = class { constructor(text,value){this.text=text;this.value=value;} };
  t.after(()=>{
    delete globalThis.document; delete globalThis.Option;
    delete globalThis.window; delete globalThis.ResizeObserver; delete globalThis.cancelAnimationFrame;
  });
  return {ui:{tools:createElement('div')},nodes};
}

test('Lesson previews include the configured day and never describe gaps as confirmed availability', t => {
  const {ui,nodes} = controls(t);
  const day = fixture();
  day.lessons[0].teachers.push('teacherC');
  day.lessons[1].periods = '0,2';
  day.lessons.push({periods:'5',teachers:['teacherA','teacherB'],suspended:true});
  day.staff[1].quota = '0';
  day.assignments.push({staffId:'teacherA',demandId:'Private duty'});
  meetingAvailability(ui,day);
  const picker = nodes.find(n => n.tag==='select');
  const status = nodes.find(n => n.attrs.role==='status');
  const chips = nodes.find(n => n.className==='teacher-chips');
  const box = nodes.find(n => n.className==='table-scroll meeting-table');
  const choose = id => {picker.value=id; picker.onchange();};
  assert.ok(picker.hasAttribute('data-staff-picker'));
  const blank=box.children.find(n=>n.tag==='table').children[1].children;
  assert.equal(blank.length,17);
  assert.ok(blank.every(row=>!row.className));
  choose('teacherB');
  assert.match(status.textContent,/P1, P3, P4, P5, P6.*P16$/);
  choose('teacherC');
  choose('teacherC');
  assert.equal(chips.children.length,2);
  assert.match(status.textContent,/Common lesson gaps · P1, P5, P6.*P16$/);
  assert.equal(box.children.filter(n=>n.attrs.role==='scrollbar').length,1);
  const rows = box.children.find(n=>n.tag==='table').children[1].children;
  assert.equal(rows.length,17);
  assert.deepEqual(rows.slice(0,6).filter(r=>r.className==='baseline-common-free').map(r=>r.children[0].textContent),['P1','P5']);
  assert.equal(rows[16].children[0].children[0].textContent,'15:00 to 15:30');
  assert.ok(rows.every(r=>r.className!=='common-free'));
  assert.doesNotMatch(JSON.stringify(box),/All selected free/i);
  assert.equal(rows[2].children[1].children[0].textContent,'0 of 2 free');
  assert.doesNotMatch(JSON.stringify(box),/Private|quota|teacherA|teacherB|teacherC/);
  chips.children[0].onclick();
  assert.match(status.textContent,/P0, P1, P5, P6.*P16$/);
  nodes.find(n=>n.textContent==='Clear selection').onclick();
  assert.equal(box.children.find(n=>n.tag==='table').children[1].children.length,17);
  assert.equal(chips.children.length,0);
  meetingAvailability(ui,{date,staff:day.staff,lessons:[]});
  assert.match(nodes.at(-1).textContent,/No timetable/);
});

test('Meeting preview ignores drafts and pending requests, retains absences and suspended gaps',t=>{
  const {ui,nodes}=controls(t);
  const day=fixture();
  for (const person of day.staff) person.available='0-16';
  day.lessons.push({id:'suspended',className:'4A',subject:'Art',teachers:['teacherB'],periods:'1,6',suspended:true});
  day.absences.push({id:'absenceFree',staff:'teacherB',periods:'1',note:'Private reason'});
  day.reportedAway=[{staffId:'teacherC',periods:[4]}];
  day.peerReservations=[{staffId:'teacherC',status:'pending',periods:[5]}];
  day.assignments=[{staffId:'teacherC',demandId:display(day)[0].id,origin:'manual'}];
  const ctx={periodStarts:{0:'07:10',1:'07:55',2:'08:30',16:'16:10'}};
  meetingAvailability(ui,day,{ctx,snapshot:schedule(day)});
  const picker=nodes.find(n=>n.tag==='select');
  for (const id of ['teacherB','teacherC']) {
    picker.value=id;
    picker.onchange();
  }
  const box=nodes.find(n=>n.className==='table-scroll meeting-table');
  const rows=box.children.find(n=>n.tag==='table').children[1].children;
  assert.equal(rows[0].children[0].children[0].textContent,'07:10 to 07:55');
  assert.equal(rows[16].children[0].children[0].textContent,'16:10 to 16:40');
  assert.deepEqual(rows.slice(0,7).map(row=>row.className==='baseline-common-free'),[true,false,false,true,false,true,true]);
  assert.equal(rows.some(row=>row.className==='common-free'),false);
  assert.equal(rows[2].children[1].children[0].textContent,'1 of 2 gaps · check first');
  assert.equal(rows[1].children[1].children.at(-1).textContent,'Unavailable · B');
  assert.equal(rows[2].children[1].children.at(-1).textContent,'Unavailable · B');
  assert.equal(rows[4].children[1].children.at(-1).textContent,'Unavailable · C');
  assert.doesNotMatch(JSON.stringify(box),/absence|reported|private|peer|quota|teacherA|teacherB|teacherC/i);
  day.lessons.at(-1).periods='17-19';
  assert.equal(availabilityPeriods(day).at(-1),19);
});

test('Meeting and capacity grids keep imported periods without guessing missing times',t=>{
  const {ui,nodes}=controls(t);
  const day=fixture();
  day.lessons[0].periods='17-19';
  const ctx={periodStarts:{16:'16:10',18:'17:20',19:'17:45'}};
  const snapshot=schedule(day);
  const expected=[
    ['P16','16:10 to 16:40'],['P17','Time not recorded'],
    ['P18','17:20 to 17:45'],['P19','17:45 to 18:15'],
  ];
  meetingAvailability(ui,day,{ctx,snapshot});
  const picker=nodes.find(n=>n.tag==='select');
  picker.value='teacherC';
  picker.onchange();
  const rows=nodes.find(n=>n.tag==='table').children[1].children;
  assert.deepEqual(rows.slice(16).map(({children:[label]})=>[label.textContent,label.children[0].textContent]),expected);
  const cap=inspectCapacity(snapshot,day.policy,availabilityPeriods(day,ctx.periodStarts));
  let capacity;
  ui.render=(_,rows)=>{capacity=rows;};
  availability(ui,day,cap,{ctx});
  assert.deepEqual(capacity.slice(16).map(({period,time})=>[period,time]),expected);
});

test('Weekly baseline preserves an untimed late lesson and labels its period',t=>{
  const {nodes}=controls(t);
  const day=buildBaseline({
    date,week:'odd',staffIds:['A'],
    lessons:[{id:'late',subject:'Music',periods:'17',className:'4A',teachers:['A']}],
  },[{id:'A',name:'Teacher A',employment:'Full time'}]);
  weeklyGrid('Teacher A','odd',[day],{16:'16:10'});
  const [times,periods]=nodes.filter(n=>n.tag==='tr');
  assert.deepEqual(times.children.at(-1).children.map(n=>n.textContent),['Time not recorded']);
  assert.equal(periods.children.at(-1).textContent,'P17');
  assert.ok(nodes.some(n=>n.tag==='strong' && n.textContent==='Music'));
});

test('My Relief Duties and the personal timetable agree on untimed duties',async t=>{
  const {ui,nodes}=controls(t);
  const ctx={
    periodStarts:{16:'16:10'},status(){},
    waDuties:{[date]:{publication:'published',periods:[{period:17,subject:'Music'}]}},
    teacherPattern:async()=>({publication:'published',day:{date,absent:[],lessons:[]}}),
  };
  let content;
  ui.showContent=node=>{content=node;};
  myReliefDuties({ui,ctx,date,today:date,personalDuties(){}});
  // The timetable can be nested alongside acknowledgment and history panels.
  // Mark the mounted subtree, independent of the order of those sections.
  function connect(node) {
    if (!node?.children) return;
    node.isConnected=true;
    node.children.forEach(connect);
  }
  connect(content);
  await Promise.resolve();
  const duty=nodes.find(n=>n.tag==='td' && n.children[0]?.textContent==='P17');
  assert.equal(duty.children.at(-1).textContent,'Time not recorded');
  assert.equal(nodes.find(n=>n.className==='duty-publication').colSpan,5);
  const header=nodes.find(n=>n.tag==='th' && n.textContent==='P17');
  assert.equal(header.children.at(-1).textContent,'Time not recorded');
});

test('Check availability does not certify closure dates or unverified or completely suspended plans',t=>{
  const {ui}=controls(t);
  const day=fixture();
  const cap=inspectCapacity(schedule(day),day.policy,availabilityPeriods(day));
  const messages=[];
  ui.showContent=content=>messages.push(content.textContent);
  ui.render=()=>assert.fail('The availability grid must stay hidden');
  for (const extra of [{schoolDay:false},{verified:false},{lessons:day.lessons.map(l=>({...l,suspended:true}))}])
    availability(ui,{...day,...extra},cap);
  assert.deepEqual(messages,Array(3).fill('No verified school timetable for this date.'));
});

test('Only the published reader opens for ordinary staff. It has no lesson editing controls or hints', t => {
  const {ui,nodes} = controls(t);
  const ctx = {user:{email:'user@gsps.edu.sg',role:'user'},data:{}};
  const day = {date,staff:[{id:'T1',name:'Sample'}],lessons:[
    {className:'4A',subject:'MA',venue:'Hall',periods:'1',teachers:['T1'],suspended:false},
  ]};
  const opened = [];
  const args = {ui,day,ctx,go:tab=>opened.push(tab)};
  timetable(args);
  assert.equal(nodes.length,1);
  timetable({...args,readOnly:true});
  assert.ok(nodes.some(n=>n.textContent==='Teacher timetables'));
  assert.ok(nodes.some(n=>n.tag==='datalist' && n.children[0].text==='Sample'));
  timetable({...args,readOnly:true,day:{date,staff:[],lessons:[]}});
  assert.ok(nodes.some(n=>n.textContent==='Timetable not yet available for this date.'));
  assert.ok(!nodes.some(n=>/Edit lessons/.test(n.textContent)));
  ctx.data.onDuty = {[date]:[ctx.user.email]};
  timetable(args);
  nodes.find(n=>n.textContent==='Edit lessons').onclick();
  assert.deepEqual(opened,['Lessons']);
});

function deployRow(cap, group = 'UT') {
  return quotaInputs({
    teachers:[{id:'T',staffId:'teacherC',ttbName:'C',status:'Deploy',employmentIds:group}],
    groups:[{id:group,short:group,employment:true}],
    offloads:[{targets:'g:'+group,rate:'',cap}],
    ip:{assignments:[
      {subjectId:'EL',teacherId:'T',weeklyPeriods:18},
      {subjectId:'FT',teacherId:'T',weeklyPeriods:4},
      {subjectId:'Assembly',teacherId:'T',weeklyPeriods:1},
    ]},
    subjects:['EL','FT','Assembly'].map(id => ({id,short:id})),
    specifics:{Assembly:{teaching:false}},
    safety:[{days:[0],teachers:{0:'T'}}],
    plts:[{id:'one'}],placements:{plts:{one:{members:['T']}}},
  });
}

test('UT requires a verified cap even with a legacy manual R. Other caps use teaching and form only', () => {
  const day = fixture();
  day.staff[1].group = 'Excluded';
  day.staff[2].group = 'UT';
  const active = d => inspectCapacity(schedule(d),d.policy,[2]).periods[0].green;
  assert.deepEqual(active(day), []);
  const uncapped = calculateQuotas(deployRow(''));
  assert.ok(uncapped[0].quota > 0);
  assert.match(uncapped[0].details,/Missing UT cap/);
  const unavailable = quotaPreview(uncapped,day,{}, {overwrite:true});
  assert.equal(unavailable.day.staff[2].quota,'4');
  assert.deepEqual(active(unavailable.day), []);
  const source = deployRow('27.5');
  const projected = openingCap(source.staff[0]);
  assert.deepEqual(projected, {employmentCapRequired:true,actualWeeklyCap:27.5,actualWeeklyOccupied:null});
  Object.assign(day.staff[2], openingCap(projected));
  assert.deepEqual(active(day), []);
  const [r] = calculateQuotas(source);
  assert.deepEqual([r.capWorkload,r.quota],[26,1]);
  const saved = quotaPreview([r],day,{});
  assert.equal(saved.changes,1);
  assert.equal(saved.day.staff[2].quota,'4');
  assert.deepEqual(active(saved.day), ['teacherC']);
  assert.equal(run(saved.day,'verified','fill-only',0).day.assignments.length,1);
  assert.equal(quotaPreview([r],saved.day,{}).changes,0);
  const [bt] = calculateQuotas(deployRow('27.5','BT'));
  assert.deepEqual([bt.capWorkload,bt.quota],[22,5]);
  assert.equal(openingCap(bt,1).actualWeeklyOccupied,23);
  const capped = quotaPreview(calculateQuotas(deployRow('26')),saved.day,{});
  assert.deepEqual(active(capped.day),[]);
  capped.day.staff[2].actualWeeklyOccupied = -1;
  assert.throws(()=>schedule(capped.day), /employment cap/);
});

test('Baseline imports require verified weekly history. Offline reserve uses the same cap as online', () => {
  const source = deployRow('26');
  const day = buildBaseline({
    date,week:'single',staffIds:['teacherC'],
    lessons:[{id:'lesson',subject:'EL',periods:'1',className:'4A',teachers:['teacherC']}],
  },source.staff);
  const teacher = day.staff[0];
  assert.equal(teacher.actualWeeklyCap,26);
  assert.equal(teacher.actualWeeklyOccupied,null);
  teacher.quota = '3';
  teacher.available = '1-8';
  const capacity = d => inspectCapacity(schedule(d),d.policy,[2]);
  assert.equal(capacity(day).verified,false);
  const applied = quotaPreview(calculateQuotas(source),day,{}).day;
  assert.equal(capacity(applied).verified,true);
  const offline = staplerSnapshot(applied).data.days[date];
  assert.equal(capacity(offline).verified,true);
  assert.equal(offline.staff[0].actualWeeklyOccupied,26);
  assert.equal(offline.staff[0].actualWeeklyCap,26);
  assert.deepEqual(capacity(offline).periods[0].green,[]);
});

test('Apply R and Copy day agree on weekly occupancy. Duplicate periods block both carry options', () => {
  const [row] = calculateQuotas(deployRow('30'));
  const populated = quotaPreview([row], emptyDay(date), {}, {add:true}).day;
  const person = populated.staff[0];
  assert.equal(person.actualWeeklyOccupied,26);
  assert.equal(person.quota,'4');
  person.given = '9';
  const publication = [
    {cover:'C',coverStaffId:person.id,period:1},
    {cover:'C',coverStaffId:person.id,period:2,charge:0},
  ];
  const data = {days:{[date]:populated},published:{[date]:publication}};
  const next = '2027-01-05';
  const copy = (to,weekly = true) => copyPreview(data,emptyDay(to),date,{weekly,annual:true});
  const applied = quotaPreview([row],emptyDay(next),{
    [date]:publishedCounts(publication), [next]:{[person.id]:3},
  },{add:true}).day.staff[0];
  assert.equal(applied.actualWeeklyOccupied,27);
  assert.equal(applied.quota,'3');
  assert.deepEqual(copy(next).day.staff[0], {...applied,given:'10'});
  assert.equal(copy(next,false).day.staff[0].actualWeeklyOccupied,null);
  assert.equal(copy('2027-01-11').day.staff[0].actualWeeklyOccupied,null);
  publication.push({...publication[1],charge:1});
  const result = copy(next);
  assert.equal(result.unknown,1);
  assert.equal(result.canAnnual,false);
  assert.equal(result.canWeekly,false);
  assert.equal(result.day.staff[0].actualWeeklyOccupied,null);
  assert.equal(result.day.staff[0].quota,'');
  assert.equal(result.day.staff[0].given,'');
  const reset = quotaPreview([row],{...populated,date:next},{[date]:null});
  assert.equal(reset.day.staff[0].actualWeeklyOccupied,null);
  assert.equal(reset.day.staff[0].quota,'4');
});
test('home routes respect dated access, WhatsApp and administrator settings', () => {
  const keys = (...args) => pages(...args).map(p => p.key);
  const staff = keys(false,false,false,true), editor = keys(true,false,false,true);
  const manager = keys(false,true,true,true), admin = keys(true,true,true,true,true);
  assert.ok(staff.includes('Lesson cover'));
  for (const key of ['Baseline','Class view','Statistics','Opening balances','Relief']) {
    assert.ok(!staff.includes(key) && !manager.includes(key));
    assert.ok(editor.includes(key) && admin.includes(key));
  }
  for (const key of ['Manage Absence Type','Custom Notifications','Recess Regression']) {
    assert.ok(admin.includes(key));
    assert.ok(!editor.includes(key) && !manager.includes(key) && !staff.includes(key));
  }
  assert.equal(new Set(admin).size, admin.length);
  assert.deepEqual(admin.slice(0,8), ['Report','Mine','Relief','Notify','Absences','Manage ad hoc relief','Stapler','WhatsApp Inbox']);
});

test('manual decisions preserve peer work and zero-charge combined lessons offline', () => {
  const day = fixture();
  const [a,b,c] = display(day);
  updateChoice(day, a.id, 'teacherB', 'Private reason', 'combine');
  updateChoice(day, b.id, null, 'A teacher is present', 'skip');
  day.assignments.push({demandId:c.id,staffId:'teacherC',origin:'peer'});
  assert.throws(() => updateChoice(day,c.id,null,'','release'), /peer/);
  assert.deepEqual(display(day).map(r=>r.origin), ['manual','No relief','peer']);
  const snapshot = staplerSnapshot(day);
  const output = display(snapshot.data.days[date]);
  assert.equal(output[0].charge, 0);
  assert.equal(output[1].origin, 'No relief');
  assert.equal(output[2].origin, 'peer');
  assert.doesNotMatch(JSON.stringify(snapshot), /Private|teacherA|lessonA|teacherC|A teacher is present/);
  updateChoice(day, a.id, null, '', 'release');
  updateChoice(day, b.id, null, '', 'resume');
  assert.equal(schedule(day).assignments.length, 1);
  assert.deepEqual(day.noCoverReasons, {});
});

test('range includes visible data once, no claims about unavailable dates or duplicate duties', () => {
  const day = fixture();
  const [a,b,c] = display(day);
  updateChoice(day,a.id,'teacherB','Combine','combine');
  updateChoice(day,b.id,'teacherC','');
  updateChoice(day,c.id,'teacherC','');
  const rows = display(day);
  const data = {days:{[date]:day},published:{[date]:[...rows,rows[0]]}};
  const result = summariseRange(data,date,date);
  assert.equal(result.totals.find(r => r.id==='teacherA').absent,3);
  assert.equal(result.details[0].combined,'');
  assert.equal(result.details[0].charged,'');
  assert.equal(result.details[0].relief,'');
  assert.deepEqual(result.details[0].partial,{relief:2,combined:0,charged:2});
  assert.equal(result.unknown,2);
  const clean=summariseRange({...data,published:{[date]:rows}},date,date);
  assert.equal(clean.details[0].combined,1);
  assert.equal(clean.details[0].charged,2);
  assert.equal(clean.details[0].relief,3);
  assert.equal(summariseRange(data,'2027-01-05','2027-02-01').details.length,0);
});

const rule = { id:'n1', levels:[4], classes:['4A'], periods:[2], enabled:true, text:'Meet in the hall' };
function publication(id, rules) {
  const rows = [
    { id:'r1', className:'4A', period:2, subject:'MA', coverStaffId:'a' },
    { id:'r2', className:'4A', period:3, subject:'MA', coverStaffId:'b' },
  ];
  return { archive:[{id,date,rows}], published:{[date]:rows},visibility:{[date]:true},customInstructions:rules };
}
test('custom directions validate, never target a draft, a different class, period or an expired duty', () => {
  const data = publication('p1',[rule]), rows = data.published[date];
  assert.throws(() => validateCustomInstructions([{...rule,levels:[7]}]));
  assert.throws(() => validateCustomInstructions([{...rule,enabled:1}]));
  assert.throws(() => validateCustomInstructions([{...rule,levels:[],text:' '}]));
  assert.deepEqual(directions([rule],{...rows[0],className:'4B'}), []);
  assert.deepEqual(directions([{...rule,enabled:false}],rows[0]), []);
  const args = {date, data, now:Date.parse(date+'T07:30:00+08:00'),
    contacts:[{id:'a',name:'One',mobile:'81112222'},{id:'b',name:'Two',mobile:'81112223'}]};
  const jobs = directionNotices(args,[rule],[]);
  assert.equal(jobs.length,1);
  assert.equal(jobs[0].recipient.id,'a');
  assert.equal(jobs[0].ruleKey,'conditional_relief_instruction');
  assert.match(jobs[0].fields.changed_or_cancelled_duties,/Meet in the hall/);
  const {templateKey, fields} = jobs[0];
  const rendered = templateFor(templateKey, fields, snapshotTemplates);
  assert.equal(rendered.name,'gsis_relief_updated_v1');
  assert.equal(rendered.components[0].parameters.length,4);
  assert.match(rendered.components[0].parameters[2].text,/Meet in the hall/);
  assert.match(rendered.components[0].parameters[3].text,/publication=p1/);
  assert.throws(() => templateFor(templateKey,fields,mergeTemplates([])), /No approved/);
  assert.deepEqual(directionNotices({...args,data:{...data,visibility:{}}},[rule],[]),[]);
  assert.deepEqual(directionNotices({...args,previous:data},[rule],[]),[]);
  assert.deepEqual(directionNotices({...args,now:args.now+1800000},[rule],[]),[]);
  assert.deepEqual(directionNotices({...args,previous:publication('p0',[rule])},[rule],[rule]),[]);
  assert.deepEqual(directionNotices({...args,contacts:[...args.contacts,{id:'c',mobile:'81112222',name:'Three'}]},[rule],[]),[]);
});

test('only a visible publication queues directions under the existing instruction setting', t => {
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql = { exec:(q,...args) => db.prepare(q).all(...args) };
  setupDispatch(sql);
  db.exec('CREATE TABLE contact_profiles(staff TEXT,data TEXT); CREATE TABLE publications(data TEXT)');
  const email = 'teacher@gsps.edu.sg';
  sql.exec('INSERT INTO contact_profiles VALUES(?,?)','a',JSON.stringify({email,directoryName:'Teacher', mobile:'81112222'}));
  sql.exec('UPDATE wa_settings SET enabled=1');
  const now = Date.parse(date + 'T07:20:00+08:00');
  const jobs = () => sql.exec("SELECT payload FROM wa_jobs WHERE status='queued'")
    .map(r=>JSON.parse(r.payload)).filter(job=>job.ruleKey==='conditional_relief_instruction');
  const draft = {customInstructions:[rule],days:{[date]:emptyDay(date)}};
  const first = {...draft,...publication('p1',[rule])};
  changeNotices(sql,'roster',draft,{},email,1,now);
  assert.deepEqual(jobs(),[]);
  changeNotices(sql,'roster',first,draft,email,2,now);
  changeNotices(sql,'roster',first,first,email,3,now);
  assert.equal(jobs().length,1);
  assert.equal(jobs()[0].publication,'p1');
  assert.equal(jobs()[0].recipient.id,'a');
  assert.match(ownDuties(sql,first,email)[date].periods[0].instruction,/Meet in the hall/);
  assert.deepEqual(ownDuties(sql,first,'other@gsps.edu.sg'),{});
  const hidden = {...first,visibility:{}};
  assert.deepEqual(ownDuties(sql,hidden,email),{});
  sql.exec("INSERT INTO wa_preferences VALUES(1,?)",JSON.stringify({enabled:['relief_updated'],timing:{}}));
  const next = {...draft,...publication('p2',[{...rule,text:'Changed'}])};
  next.archive.unshift(...first.archive);
  changeNotices(sql,'roster',next,first,email,4,now);
  assert.equal(jobs().length,1);
  assert.match(ownDuties(sql,next,email)[date].periods[0].instruction,/Changed/);
});

test('directions freeze at publication and only changed duties require fresh acknowledgement', t => {
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql = { exec:(q,...args) => db.prepare(q).all(...args) };
  sql.exec('CREATE TABLE wa_ack(publication TEXT,staff TEXT,at INTEGER,PRIMARY KEY(publication,staff))');
  setupAcknowledgements(sql);
  const first = publication('p1',[rule]);
  carryAcknowledgements(sql,{},first);
  sql.exec("INSERT INTO wa_ack VALUES('p1','a',1),('p1','b',2)");
  const draft = {...first,customInstructions:[{...rule,text:'New direction'}]};
  carryAcknowledgements(sql,first,draft);
  assert.deepEqual(publishedRules(sql,'p1'), [rule]);
  const second = publication('p2',draft.customInstructions);
  second.archive.unshift(...first.archive);
  carryAcknowledgements(sql,draft,second);
  assert.equal(publishedRules(sql,'p2')[0].text, 'New direction');
  assert.deepEqual(sql.exec("SELECT staff FROM wa_ack WHERE publication='p2'").map(r=>r.staff), ['b']);
});

test('legacy CSV and paste preserve weekly R, match names and require a valid historical cutoff', () => {
  const day = fixture();
  day.staff[0].name = 'Teacher A, "John"';
  const source = '\uFEFF"Teacher","Cumulative quota to date (periods)","Cumulative relief done to date (periods)","As of date"\r\n"Teacher A, ""John""","21","22","2027-01-03"\r\n"B","5","0","2027-01-03"';
  const changes = openingChanges(day.staff, readOpeningPaste(source,date));
  assert.deepEqual(changes.map(({person,field,value}) => [person.id,field,value]), [
    ['teacherA','given','22'],['teacherA','entitlement','21'],
    ['teacherB','given','0'],['teacherB','entitlement','5'],
  ]);
  assert.deepEqual(readOpeningPaste('B\t4\t1',date),[['B','','1','4']]);
  assert.throws(()=>readOpeningPaste('B,4,0,2027-01-04',date), /through/);
  assert.throws(()=>readOpeningPaste('B,4,0,2026-12-31','2027-01-01'), /same year/);
  assert.throws(()=>readOpeningPaste('B,4,=1+1',date));
  assert.throws(()=>readOpeningPaste('"B,5,2',date));
  assert.equal(day.staff[0].quota,'4');
  assert.equal(day.staff[0].given,undefined);
});

test('balance workbook matching fails closed on duplicates, stale IDs, unknown staff and invalid amounts', () => {
  const {staff} = fixture();
  const base = ['a','4.5','','2'];
  assert.deepEqual(openingChanges(staff,[base]).map(e=>e.field),['quota','entitlement']);
  assert.throws(()=>openingChanges(staff,[base,[' A ','','0','0']]), /Duplicate/);
  assert.throws(()=>openingChanges(staff,[Object.assign([...base],{rowId:'teacherB'})]), /ID/);
  assert.throws(()=>openingChanges([...staff,{name:'A',id:'a2'}],[base]), /name/);
  assert.throws(()=>openingChanges(staff,[['A','101','','']]), /Weekly/);
  assert.throws(()=>openingChanges(staff,[['A','','-1','']]), /Annual/);
  assert.throws(()=>openingChanges(staff,[['A','','','Infinity']]), /Annual/);
  staff[0].group = 'Daily ad hoc';
  assert.throws(()=>openingChanges(staff,[base]), /name/);
});

test('duty ranges apply inclusively and reject conflicting access without touching saved lists', () => {
  const a = 'a@gsps.edu.sg', b = 'b@gsps.edu.sg';
  const saved = {'2027-01-03':[b],[date]:[a],'2027-01-05':[a],'2027-01-07':[b]};
  const edited = dutyRange(saved,date,'2027-01-06',[a,b,a],date);
  assert.deepEqual(edited['2027-01-03'],[b]);
  assert.deepEqual(edited['2027-01-07'],[b]);
  for (const d of [date,'2027-01-05','2027-01-06']) assert.deepEqual(edited[d],[a,b]);
  assert.throws(()=>dutyRange(saved,date,'2027-01-07',[a],date), /different team/);
  assert.throws(()=>dutyRange(saved,date,'2027-01-06',[], '2027-01-05'), /later date/);
  assert.throws(()=>dutyRange(saved,date,'2027-02-30',[b],date), /Choose/);
  assert.throws(()=>dutyRange(saved,date,date,['a@example.com'],date), /school/);
  assert.deepEqual(dutyRange(saved,date,'2027-01-05',[],date),{'2027-01-03':[b],'2027-01-07':[b]});
  assert.deepEqual(saved[date],[a]);
  assert.equal(saved['2027-01-06'],undefined);
});

test('year boundary, republished and hidden days use one SQL read per 80 personal dates', t => {
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  let count = 0;
  const sql = { exec(q,...args) {
    count++;
    assert.ok(args.length <= 81);
    return db.prepare(q).all(...args);
  }};
  setupDispatch(sql);
  const directory = [{id:'a',email:'a@gsps.edu.sg'},{id:'b',email:'b@gsps.edu.sg'}];
  const days = {published:{},archive:[],visibility:{}};
  const first = '2026-12-31';
  for (let i=0;i<164;i++) {
    const key = new Date(Date.parse(first) + i*86400000).toISOString().slice(0,10);
    const rows = publication('p'+i,[]).published[date];
    days.published[key] = i===163 ? rows.slice(1) : rows;
    days.visibility[key] = i !== 162;
    days.archive.push({id:'p'+i,date:key});
  }
  sql.exec("INSERT INTO wa_ack VALUES('p0','a',1),('p1','b',1),('p80','a',1),('p160','a',1)");
  sql.exec("INSERT INTO roster_directions VALUES('p1',?),('p161',?)",JSON.stringify([rule]),JSON.stringify([rule]));
  days.archive.push({id:'new',date:first});
  days.archive.splice(78,1); // a publication without an archive entry cannot appear
  count = 0;
  const duties = ownDuties(sql,days,directory[0].email,directory);
  assert.equal(count,3);
  assert.equal(Object.keys(duties).length,161);
  assert.deepEqual(duties[first].publication,'new');
  assert.equal(duties[first].acknowledged,false);
  assert.equal(duties['2027-01-01'].acknowledged,false);
  assert.match(duties['2027-01-01'].periods[0].instruction,/Meet in the hall/);
  assert.deepEqual(Object.values(duties).filter(d=>d.acknowledged).map(d=>d.publication),['p80','p160']);
  assert.equal(Object.values(duties).filter(d=>d.periods[0].instruction).length,2);
  count = 0;
  assert.deepEqual(ownDuties(sql,days,directory[0].email,[...directory,directory[0]]),{});
  assert.deepEqual(ownDuties(sql,{...days,visibility:{}},directory[0].email,directory),{});
  assert.equal(count,0);
});

test('hidden snapshots remain private and their instructions survive a draft change and reveal', t => {
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql = { exec:(q,...args) => db.prepare(q).all(...args) };
  setupDispatch(sql);
  const directory = [{id:'a',email:'a@gsps.edu.sg'}];
  const hidden = {...publication('p1',[rule]),visibility:{}};
  carryAcknowledgements(sql,{},hidden);
  carryAcknowledgements(sql,{},hidden);
  const changed = {...hidden,customInstructions:[{...rule,text:'Later draft'}]};
  carryAcknowledgements(sql,hidden,changed);
  assert.deepEqual(ownDuties(sql,changed,directory[0].email,directory),{});
  const visible = {...changed,visibility:{[date]:true}};
  carryAcknowledgements(sql,changed,visible);
  assert.equal(ownDuties(sql,visible,directory[0].email,directory)[date].periods[0].instruction,'SMC · Meet in the hall');
});
