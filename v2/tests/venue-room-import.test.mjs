import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { readWorkbook } from '../public/excel.js';
import { roomSettingsImport } from '../public/suite-venues.js';
import { checkRegister, register } from '../server/venue-source.mjs';
import { validate } from '../server/suite-venues.mjs';

const admin = { role:'admin', email:'admin@gsps.edu.sg' };
const room = (unit,name) => ({ id:crypto.randomUUID(), unit, name, capacity:20, buffer:0,
  enabled:true, restricted:false, special:false, owners:[], notes:'', link:'' });
const row = (r,linked='',notes='Updated') =>
  [r.unit,r.name,r.enabled ? 'Yes' : 'No',String(r.capacity),String(r.buffer),linked,notes];
const keyed = (r,linked,notes) => Object.assign(row(r,linked,notes),{rowId:r.id});
function fixture() {
  const hall=room('A2-01','Hall'), studio=room('A2-02','Studio'), replacement=room('A2-03','Replacement');
  studio.link=hall.id;
  const booking={id:crypto.randomUUID(),kind:'Booking',room:hall.id,date:'2099-04-09',from:'09:00',to:'10:00',
    owner:admin.email,status:'Confirmed',purpose:'Practice',size:4,series:''};
  const data=register({rooms:[hall,studio,replacement],bookings:[booking]},[studio,{...replacement,unit:hall.unit}]);
  return {data,studio,hall:data.rooms[2],replacement:data.rooms[1],deployed:[studio.id,replacement.id]};
}

test('A partial room import keeps a closed shared space by ID when Deploy reuses its unit',()=>{
  const {data,studio,hall,deployed}=fixture();
  const matrix=[row(studio,hall.unit)];
  const plan=roomSettingsImport(data.rooms,deployed,matrix);
  assert.equal(plan.previewRow(matrix[0]).id,studio.id);
  assert.deepEqual(plan.rooms,[{...studio,notes:'Updated'},...data.rooms.slice(1)]);
  assert.equal(data.rooms[0].notes,'');
  const next={...data,rooms:plan.rooms};
  checkRegister(next,data,deployed);
  validate(next,data,admin,{deployedIds:deployed});
  const overlap={...data.bookings[0],id:crypto.randomUUID(),room:studio.id};
  assert.throws(()=>validate({...next,bookings:[...next.bookings,overlap]},next,admin,
    {deployedIds:deployed}),/unavailable.*linked rooms/);
});

test('A new shared space cannot use an ambiguous or retired unit, while an explicit blank unlinks',()=>{
  const {data,studio,hall,deployed,replacement}=fixture();
  const before=structuredClone(data.rooms);
  const unlinked={...studio,link:''};
  for (const unit of [hall.unit,'a2-01']) {
    assert.throws(()=>roomSettingsImport([unlinked,replacement,hall],deployed,[row(unlinked,unit)]),
      /shared space.*Edit venue/i);
  }
  assert.throws(()=>roomSettingsImport([unlinked,hall],[studio.id],[row(unlinked,hall.unit)]),/closed/i);
  assert.throws(()=>roomSettingsImport(data.rooms,deployed,[row(studio,'X')]),/unknown shared space/i);
  assert.equal(roomSettingsImport(data.rooms,deployed,[row(studio)]).rooms[0].link,'');
  assert.deepEqual(data.rooms,before);
});

test('Reused units need the current room identity before editing capacity, buffer, opening or conditions',()=>{
  const {data,studio,hall,deployed,replacement}=fixture();
  const next={...replacement,enabled:false,buffer:15,capacity:40};
  const changes=keyed(next);
  for (const rooms of [data.rooms,[...data.rooms].reverse()]) {
    assert.throws(()=>roomSettingsImport(rooms,deployed,[row(next)]),/unit.*Edit venue/i);
    assert.throws(()=>roomSettingsImport(rooms,deployed,[Object.assign(row(next),{rowId:studio.id})]),/unit/i);
    assert.throws(()=>roomSettingsImport(rooms,deployed,[Object.assign(row(next),{rowId:crypto.randomUUID()})]),/unit/i);
    const plan=roomSettingsImport(rooms,deployed,[keyed(hall,'',''),changes,keyed(studio,hall.unit,'')]);
    assert.equal(plan.previewRow(changes).id,replacement.id);
    assert.deepEqual(plan.rooms.find(r=>r.id===hall.id),hall);
    assert.deepEqual(plan.rooms.find(r=>r.id===replacement.id),{...next,notes:'Updated'});
    assert.deepEqual(plan.rooms.find(r=>r.id===studio.id),studio);
  }
});

test('Room templates retain forward references, omitted settings and existing approval controls',()=>{
  const studio={...room('A','Studio'),special:true,restricted:true,owners:['owner@gsps.edu.sg']};
  const hall=room('B','Hall'), omitted=room('C','Other');
  const updated=row(studio,hall.unit);
  updated.push('Local','No','No','');
  assert.throws(()=>roomSettingsImport([studio,omitted],undefined,[updated,row(hall)]),/Deploy/);
  const published=[studio,omitted,hall];
  const plan=roomSettingsImport(published,published.map(r=>r.id),[updated,row(hall)]);
  assert.deepEqual(plan.rooms[0],{...studio,link:plan.rooms[2].id,notes:'Updated'});
  assert.deepEqual(plan.rooms[1],omitted);
  assert.equal(plan.rooms[2].unit,'B');
  assert.throws(()=>roomSettingsImport([studio],[studio.id],[row(studio),keyed(studio)]),/duplicate/i);
  assert.throws(()=>roomSettingsImport([studio],[studio.id],[row(hall)]),/Deploy/);
});

test('Missing room fields and blank numeric settings cannot silently erase previous values',()=>{
  const {data,studio,hall,deployed}=fixture();
  const complete=row(studio,hall.unit);
  const before=structuredClone(data.rooms);
  for (const index of [0,1,2,3,4,5,6]) {
    const sparse=complete.slice();
    delete sparse[index];
    assert.throws(()=>roomSettingsImport(data.rooms,deployed,[sparse]));
    assert.throws(()=>roomSettingsImport(data.rooms,deployed,[complete.slice(0,index)]));
  }
  for (const index of [3,4]) {
    for (const value of ['','-1','1.5','invalid']) {
      const bad=complete.slice();
      bad[index]=value;
      assert.throws(()=>roomSettingsImport(data.rooms,deployed,[bad]));
    }
  }
  assert.deepEqual(data.rooms,before);
});

test('The standard Excel reader returns room IDs and rejects an omitted Shared space column',async t=>{
  const {data,studio,hall,replacement,deployed}=fixture();
  const headers=['Unit','Venue','Open','Capacity','Buffer (min)','Shared space','Booking conditions',
    'Source','Booking policy','Room owners'];
  const legacy=[...headers.slice(0,8),'Always require approval','Special venue','Room owners'];
  // Use the real workbook parser with only the script loader replaced.
  globalThis.window={ExcelJS};
  globalThis.document={createElement:()=>({}),head:{append:script=>script.onload()}};
  t.after(()=>{delete globalThis.window;delete globalThis.document;});
  const book=new ExcelJS.Workbook(),sheet=book.addWorksheet('Room settings');
  sheet.addRow([...legacy,'_PlanRowId']);
  sheet.getColumn(12).hidden=true;
  for (const r of [hall,replacement,studio])
    sheet.addRow([...row(r,r===studio?hall.unit:'',r===studio?'Notes only':''),r===hall?'Local':'Deploy','No','No','',r.id]);
  const parse=async()=>readWorkbook(new Blob([await book.xlsx.writeBuffer()]),headers,500,true);
  const matrix=await parse();
  assert.deepEqual(matrix.map(r=>r.rowId),[hall.id,replacement.id,studio.id]);
  const plan=roomSettingsImport(data.rooms,deployed,matrix);
  assert.deepEqual(plan.rooms,[{...studio,notes:'Notes only'},replacement,hall]);
  assert.equal(matrix[2].length,headers.length);
  sheet.getCell(1,10).value='Unexpected';
  await assert.rejects(parse(),/template|column/i);
  sheet.spliceColumns(10,1);
  sheet.getCell(1,9).value='Booking policy';
  const current=await parse();
  assert.deepEqual(current.map(r=>r.rowId),[hall.id,replacement.id,studio.id]);
  assert.deepEqual(roomSettingsImport(data.rooms,deployed,current).rooms,plan.rooms);
  sheet.spliceColumns(6,1);
  await assert.rejects(parse(),/template|column/i);
});
