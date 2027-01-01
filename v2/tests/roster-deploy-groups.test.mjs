import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { Suite } from '../server/suite.mjs';
import { calculateQuotas, quotaInputs, rosterGroup } from '../public/roster-quota.js';
import { quotaPreview } from '../public/suite-quota.js';
import { buildBaseline } from '../public/roster-import.js';
import { emptyDay, run } from '../public/suite-roster-policy.js';

const date = '2099-01-05';
const teacher = (id,appointmentId='',employmentIds='') => ({
  id,staffId:'staff_'+id,status:'Deploy',ttbName:'Teacher '+id,appointmentId,employmentIds,
});
function source() {
  return {
    name:'Synthetic',revision:7,
    groups:[
      {id:'heads',short:'HOD',employment:false},
      {id:'new',short:'BT',employment:true},
      {id:'part',short:'4/5',employment:true},
      {id:'adjunct',short:'FAJT',employment:true},
      {id:'ut',short:'UT',employment:true},
    ],
    appointments:[{id:'math',short:'Math lead'},{id:'language',short:'HOD EL'}],
    memberships:{math:['heads']},
    teachers:[
      {...teacher('ordinary'),ttbName:'Example (HOD) (BT)',custom:'BT',notes:'HOD'},
      teacher('head','math'),
      {...teacher('acting','language'),acting:true},
      teacher('beginning','','new'),
      teacher('part','','new,part'),
      teacher('adjunct','','new,adjunct'),
      teacher('ut','math','ut'),
    ],
    offloads:[
      {targets:'g:heads',rate:'30'},
      {targets:'a:language',rate:'30',acting:'20'},
      {targets:'g:new',rate:'20'},
      {targets:'g:part',rate:'20'},
      {targets:'g:ut',rate:'',cap:'20'},
    ],
  };
}
const groups = ['EO','HOD','HOD','BT','4/5','FAJT','UT'];
const staffIds = source().teachers.map(t=>t.staffId);
const baseline = {date,week:'single',staffIds,lessons:[
  {id:'math',className:'1A',subject:'Math',teachers:[staffIds[0]],periods:'3'},
]};

test('Full time groups follow linked roles. Quotas, acting offload and employment caps remain separate',()=>{
  const inputs = quotaInputs(source());
  assert.deepEqual(inputs.staff.map(rosterGroup),groups);
  assert.deepEqual(inputs.staff.map(p=>p.employment),
    ['Full time','Full time','Full time','Full time','4/5','FAJT','UT']);
  assert.equal(inputs.headcount,5);
  const rows = calculateQuotas(inputs);
  assert.deepEqual(rows.slice(1,6).map(p=>p.offload),[.3,.2,.2,.2,.2]);
  assert.equal(rows[4].budget,67.2);
  assert.equal(rows[5].budget,65);
  assert.equal(rows[6].cap,20);
  assert.equal(rows[6].capBasis,'total');
  const added = quotaPreview(rows,emptyDay(date),{},{add:true}).day;
  assert.deepEqual(added.staff.map(p=>p.group),groups);
  added.staff[1].group = 'Excluded';
  assert.equal(quotaPreview(rows,added,{},{add:true,overwrite:true}).day.staff[1].group,'Excluded');
});

test('Moving the HOD or BT chip ahead of other EOs changes the selected teacher',()=>{
  for (const [group,id] of [['HOD','staff_head'],['BT','staff_beginning']]) {
    const day = buildBaseline(baseline,quotaInputs(source()).staff);
    for (const p of day.staff) {
      p.available = ['staff_head','staff_beginning'].includes(p.id) ? '3' : '';
      p.quota = p.id===id ? '1' : '6';
    }
    day.absences = [{id:'absence',staff:staffIds[0],periods:'3'}];
    day.policy.layers[2].groups = day.policy.layers[2].groups.filter(g=>g!==group);
    day.policy.layers[1].groups.push(group);
    const result = run(day,crypto.randomUUID(),'auto','2099-01-05T00:00:00Z');
    assert.deepEqual(result.day.assignments.map(a=>a.staffId),[id]);
  }
});

test('Add from Deploy, saved aSc import and a new independent STAPLER date agree on groups',t=>{
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql = {exec(query,...args) {
    const rows = db.prepare(query).all(...args);
    rows.toArray = ()=>rows.slice();
    return rows;
  }};
  const user = {email:'admin@gsps.edu.sg',role:'admin'};
  const suite = new Suite(sql,{ADMIN_EMAILS:user.email+',second@gsps.edu.sg'});
  sql.exec('CREATE TABLE publications(data TEXT)');
  sql.exec('CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify(source()));
  const call = (action,data)=>suite.run('roster',action,user,data && {expectedActor:user.email,...data});
  const {staff, quotaInputs}=call('state');
  assert.deepEqual(staff.map(p=>p.group),groups);
  const imported = call('save',{revision:0,data:{importBaseline:baseline,deployRevision:quotaInputs.revision}});
  assert.deepEqual(imported.data.days[date].staff.map(p=>p.group),groups);
  const next = '2099-01-06';
  const start = call('stapler',{action:'acquire',date:next,revision:1,version:0,blank:true});
  const guard = state=>({date:next,revision:1,version:state.version,token:start.token});
  const saved = call('stapler',{action:'save',...guard(start),lessons:[
    {...baseline.lessons[0],teachers:[start.staff[0].id]},
  ]});
  const confirmed = call('stapler',{action:'confirm',...guard(saved)});
  const result = call('save',{revision:1,data:{applyStapler:{...guard(confirmed),reviewedStarts:confirmed.schoolPeriodStarts}}});
  assert.deepEqual(result.data.days[next].staff.map(p=>p.group),groups);
  assert.deepEqual(result.data.days[date],imported.data.days[date]);
});
