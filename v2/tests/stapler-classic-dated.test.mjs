import test from 'node:test';
import assert from 'node:assert/strict';
import legacy from '../../roster-update/public/roster-stapler-model.js';

for (const [i,weekday] of ['Monday','Tuesday','Wednesday','Thursday'].entries()) {
  test('Original Classic day import keeps the '+weekday+' baseline and checks an explicit name choice',()=>{
    const date='2027-01-0'+(i+4);
    const periods=Array.from({length:17},(_,period)=>({period,startMinutes:420+30*period,endMinutes:450+30*period}));
    const teachers=['Example One','Example Two','Example Three'].map((name,n)=>({
      name,staffId:'t'+n,cells:periods.map(()=>['','','',''])
    }));
    for (const [n,t] of teachers.entries()) t.cells[1]=['Form','1'+('ABC'[n]),'Room '+n,''];
    const day={id:'base',date,periods,teachers,parity:'odd',endOfDayMinutes:930,recesses:[],
      formClasses:['1A','1B','1C'].map(name=>({id:name,name,level:1}))};
    const plan=legacy.create(day);
    const saved=structuredClone(plan);
    const file={app:'Stapler',stateType:'plan',selectedDate:date,selectedSheet:'Odd',selectedDay:weekday,
      startTime:'07:00',periodMinutes:30,addedTeachers:['Example One'],tiles:[
        {id:'A1P1',day:weekday,sheet:'Odd',location:'teacher',assignedPeriod:1,teacher:'Example One',
          subject:'Welcome',className:'1A',group:'',venue:''},
        ...[2,3].map(p=>({id:'B2P'+p,day:weekday,sheet:'Odd',location:'teacher',assignedPeriod:p,teacher:'Source Two',
          subject:'Gate duty',className:'',group:'',venue:'North gate'}))
      ]};
    const options={people:teachers};
    assert.throws(()=>legacy.importLegacy(plan,file,options),/Resolve/);
    assert.deepEqual(legacy.importIssues(plan,file,options).map(r=>r.name),['Source Two']);
    options.teacherMappings={'Source Two':'t1'};
    assert.throws(()=>legacy.importLegacy(plan,{...file,selectedDate:'2027-02-04'},options),/date/);
    assert.throws(()=>legacy.importLegacy(plan,{...file,periodMinutes:20},options),/timing/);
    const result=legacy.importLegacy(plan,file,options);
    assert.deepEqual(plan,saved);
    assert.deepEqual(result.baseline,saved.baseline);
    assert.equal(result.status,'draft');
    assert.equal(result.tiles.filter(t=>t.location==='pit').length,2);
    const effective=legacy.effectiveDay(result,day);
    assert.deepEqual(effective.teachers[0].cells[1],['Welcome','1A','','']);
    assert.deepEqual(effective.teachers[1].cells[1],['','','','']);
    for(const p of [2,3])assert.deepEqual(effective.teachers[1].cells[p],['Gate duty','','North gate','']);
    assert.deepEqual(effective.teachers[2].cells[1],teachers[2].cells[1]);
    const comparison=legacy.comparison(result,day);
    assert(comparison.available);
    assert(comparison.differences.some(d=>d.period===1&&d.before[0]==='Form'&&d.after[0]==='Welcome'));
  });
}
