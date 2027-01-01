import test from 'node:test';
import assert from 'node:assert/strict';
import { adHocDefault, checkAdHoc, matchAdHoc } from '../public/roster-adhoc.js';
import { emptyDay, schedule } from '../public/suite-roster-policy.js';
import { defaultPeriodStarts } from '../server/wa-roster.mjs';
import { apply } from '../server/suite-roster.mjs';

function fixture() {
  const day=emptyDay('2099-01-05');
  const user={role:'user',email:'sample@gsps.edu.sg'};
  const teacher={id:'contact',name:'Demo Person (SRE)',group:'Daily ad hoc',available:'0-16',quota:'',baseline:false};
  day.staff=[{id:'ttb',name:'Example',group:'EO',available:'0-16',quota:'1'}];
  const ctx={user,revision:42,data:{onDuty:{[day.date]:[user.email]}},
    periodStarts:defaultPeriodStarts,adHocContacts:[{id:teacher.id,name:teacher.name}]};
  return {ctx,day,teacher};
}

test('Whole day includes configured P0 and preserves gaps. Empty and unknown periods are rejected',()=>{
  assert.equal(adHocDefault(defaultPeriodStarts),'0-16');
  assert.equal(adHocDefault({0:'06:55',1:'07:35',3:'08:45',16:'14:45'}),'0-1,3,16');
  const {ctx,teacher,day}=fixture();
  for (const available of ['', '17','0-17','3-2','null','0,39'])
    assert.throws(()=>checkAdHoc(ctx,day,null,{...teacher,available},42),/period/i);
  assert.doesNotThrow(()=>checkAdHoc(ctx,day,null,{...teacher,available:'0,2-5,16'},42));
  ctx.periodStarts={0:'06:55',2:'08:00'};
  assert.throws(()=>checkAdHoc(ctx,day,null,{...teacher,available:'0-2'},42),/period/i);
});

test('Existing identities cannot be replaced by a spelling variation, a stale ID or a duplicate day row',()=>{
  const {ctx,day,teacher}=fixture();
  const attempt=patch=>checkAdHoc(ctx,day,null,{...teacher,...patch},42);
  assert.throws(()=>attempt({id:'other',name:'  DEMO   person (SRE) '}),/Contacts/);
  assert.throws(()=>attempt({id:'other',name:'Ｅxample'}),/already/i);
  assert.throws(()=>attempt({name:'Unrelated'}),/Contacts/);
  assert.throws(()=>attempt({id:'ttb'}),/already/i);
  assert.doesNotThrow(()=>attempt({}));
  day.staff.push(teacher);
  assert.throws(()=>attempt({}),/already/i);
  assert.throws(()=>checkAdHoc(ctx,day,teacher,{...teacher,name:'Renamed'},42),/Contacts/);
  assert.throws(()=>checkAdHoc(ctx,day,teacher,teacher,41),/refresh/i);
  ctx.data.onDuty={};
  assert.throws(()=>checkAdHoc(ctx,day,teacher,null,42),/duty/i);
});

test('A similar name prompts review. An exact match points to the contact without exposing mobile data',()=>{
  const contacts=[{id:'a',name:'Demo Person (SRE)',mobile:'PRIVATE'},{id:'b',name:'Demo Persons'},{id:'c',name:'Unrelated'}];
  const matches=matchAdHoc('  DEMO   Person ', 'SRE',contacts);
  assert.equal(matches.name,'DEMO Person (SRE)');
  assert.deepEqual(matches.rows,[{id:'a',name:'Demo Person (SRE)',exact:true},{id:'b',name:'Demo Persons',exact:false}]);
  assert.equal(matchAdHoc('Demo Person (SRE)','sre',contacts).name,'Demo Person (SRE)');
  assert.deepEqual(matchAdHoc('', 'SRE',contacts).rows,[]);
});

test('Partial availability edits retain assigned cover and visible duties. A conflict leaves the row intact',()=>{
  const {ctx,day,teacher}=fixture();
  day.staff.push(teacher);
  day.lessons.push({id:'lesson',teachers:['ttb'],periods:'0',subject:'Art',className:'4A',venue:''});
  day.absences.push({id:'absence',staff:'ttb',periods:'0'});
  const demandId=schedule(day).demands[0].id;
  day.assignments.push({demandId,staffId:teacher.id,origin:'manual'});
  const before=structuredClone(day);
  const save=available=>checkAdHoc(ctx,day,teacher,available ? {...teacher,available}:null,42);
  assert.throws(()=>save('1-16'),/P0.*Assign Relief/);
  assert.throws(()=>save(null),/P0.*Assign Relief/);
  assert.doesNotThrow(()=>save('0,2,16'));
  assert.deepEqual(day,before);
  day.assignments=[];
  ctx.data.published={[day.date]:[{coverStaffId:teacher.id,period:2}]};
  ctx.data.visibility={[day.date]:true};
  assert.throws(()=>save('0,3'),/P2.*publish/i);
  assert.throws(()=>save(null),/P2/);
  assert.doesNotThrow(()=>save('2'));
  ctx.data.visibility[day.date]=false;
  assert.doesNotThrow(()=>save(null));
});

test('Singapore midnight locks earlier daily activations and leaves unrelated corrections available',t=>{
  const {day,teacher}=fixture();
  const admin={email:'admin@gsps.edu.sg',role:'admin'};
  const data={days:{[day.date]:day},runs:[],published:{}};
  const activated=structuredClone(data);
  activated.days[day.date].staff.push(teacher);
  t.mock.method(Date,'now',()=>Date.parse(day.date+'T15:59:59Z'));
  assert.doesNotThrow(()=>apply(activated,data,admin));
  Date.now.mock.mockImplementation(()=>Date.parse(day.date+'T16:00:00Z'));
  assert.throws(()=>apply(activated,data,admin),/past date/i);
  assert.throws(()=>apply(data,activated,admin),/past date/i);
  const edited=structuredClone(activated);
  edited.days[day.date].staff[1].available='2-4';
  assert.throws(()=>apply(edited,activated,admin),/past date/i);
  const corrected=structuredClone(activated);
  corrected.days[day.date].staff[0].quota='2';
  assert.doesNotThrow(()=>apply(corrected,activated,admin));
});

test('A form opened before midnight cannot remove an activation after midnight, including through the Staff page',t=>{
  const {day,ctx,teacher}=fixture();
  day.staff.push(teacher);
  const earlier={...ctx.data,days:{[day.date]:day},runs:[],published:{}};
  const replacement=structuredClone(earlier);
  replacement.days[day.date].staff[1].group='EO';
  t.mock.method(Date,'now',()=>Date.parse(day.date+'T16:00:01Z'));
  assert.throws(()=>checkAdHoc(ctx,day,teacher,null,42),/past date/i);
  assert.throws(()=>apply(replacement,earlier,ctx.user),/past date/i);
  const offline={...ctx,offline:true};
  assert.doesNotThrow(()=>checkAdHoc(offline,day,teacher,null,42));
});
