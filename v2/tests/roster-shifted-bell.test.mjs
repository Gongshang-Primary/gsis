import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSchool,date } from './roster-default-school.mjs';
import { preferences } from '../server/wa-settings.mjs';
for (const employment of ['SRE','FAJT']) test(employment+' cannot cover P12 when the actual bell is 13:45',t=>{
  const f=defaultSchool(t,{employment,required:12});
  const settings=preferences(f.sql);
  Object.assign(settings.timing.periodStarts,{12:'13:45',13:'14:15',14:'14:45',15:'15:15',16:'15:45'});
  f.sql.exec('INSERT OR REPLACE INTO wa_preferences VALUES(1,?)',JSON.stringify(settings));
  assert.equal(f.state().periodStarts[12],'13:45');
  const candidates=f.capacity().green;
  assert.equal(f.wake(),true);
  const result=f.read().days[date].assignments;
  assert.deepEqual({candidates,result},{candidates:[],result:[]});
});
