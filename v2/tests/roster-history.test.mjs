import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import ExcelJS from 'exceljs';
import { classic, date, workbook, twoDates } from './classic-history-fixture.mjs';
import { historyJson, compareHistory } from '../public/roster-history.js';
import { readHistorySheet } from '../public/roster-history-workbook.js';
import { summariseRange } from '../public/roster-stats.js';
import { openingSource, openingProposal, openingHeader } from '../public/roster-opening-source.js';
import { openingReview, openingChanges } from '../public/roster-tools.js';

const staff=[{name:'Example A',id:'T',quota:'7',group:'EO'},{name:'Example B',id:'B'}];
const proposalRow={staffId:'T',name:'Example A',cumulativeDone:0,cumulativeQuota:10,asOfDate:'2026-10-29',year:'2026'};
const proposal={ok:true,data:{proposed:true,archive:{readOnly:true,throughDate:'2026-10-29',id:'archive'},rows:[proposalRow]}};

test('Opening files require a dated source. Manual paste labels missing cutoffs.',()=>{
  const parse=s=>openingSource(s,date,true);
  assert.match(openingSource('Example A,3,0',date).caption,/Manual entry.*Cutoff not supplied/);
  assert.throws(()=>parse('Example A,3,0'),/through/);
  assert.throws(()=>parse('Teacher,Quota,Completed\nExample A,3,0,2026-10-29'),/headings/);
  assert.throws(()=>parse('"Example A"other,3,0,2026-10-29'),/quotes/);
  const csv=openingHeader.join(',')+'\nExample A,3,0,';
  assert.throws(()=>openingSource(csv,date),/through/);
  assert.throws(()=>parse(csv+'2026-10-28'),/through/);
  const result=parse(csv+'2026-10-29');
  assert.match(result.caption,/Matched by name only/);
  for (const bad of [{active:false},{group:'Excluded'},{group:'Daily ad hoc'}])
    assert.equal(openingReview([{...staff[0],...bad}],result.matrix).accepted.length,0);
});

test('Archive proposals need explicit matching cutoff, year, identity and complete amounts',()=>{
  const parse=data=>openingProposal(JSON.stringify(data),date).matrix;
  const matrix=parse(proposal);
  assert.deepEqual(openingReview(staff,matrix).missing,[staff[1]]);
  assert.deepEqual(openingChanges(staff,matrix).map(e=>[e.field,e.value]),[['given','0'],['entitlement','10']]);
  assert.throws(()=>openingChanges([{...staff[0],id:'different'}],matrix),/ID changed/);
  assert.equal(staff[0].quota,'7');
  const source=proposal.data;
  for (const bad of [{proposed:false},{archive:{...source.archive,throughDate:date}},
    {archive:{...source.archive,readOnly:false}},{rows:[proposalRow,proposalRow]},
    ...[{year:'2025'},{staffId:''},{asOfDate:date},{cumulativeQuota:null},{cumulativeDone:0.5}].map(patch=>
      ({rows:[{...proposalRow,...patch}]}))]) assert.throws(()=>parse({ok:true,data:{...source,...bad}}));
  assert.throws(()=>parse(classic().payload));
  const jan={...source,archive:{...source.archive,throughDate:'2026-12-31'},
    rows:[{...proposalRow,asOfDate:'2026-12-31'}]};
  assert.throws(()=>openingProposal(JSON.stringify({ok:true,data:jan}),'2027-01-01'),/same year/);
  assert.throws(()=>openingProposal(JSON.stringify(proposal),'2026-10-31'),/2026-10-30/);
  assert.match(openingProposal(JSON.stringify(proposal),date).caption,/Archive origin unverified/);
});

test('Matrix review checks the same teacher name across the full shared date range',async()=>{
  const from='2026-10-29', book=new ExcelJS.Workbook();
  await book.xlsx.load(await workbook('matrix',false,twoDates()));
  const source=readHistorySheet(book);
  const data={days:{},published:{}};
  function add(d,id,name='Sam Lee',cover=name) {
    data.days[d]={date:d,staff:[{id,name}],absences:[]};
    data.published[d]=[{period:1,coverStaffId:id,cover}];
  }
  add(from,'T1');
  add(date,'T2','SAM  LEE');
  const compare=()=>compareHistory(source,summariseRange(data,from,date,{role:'admin'}));
  for (const row of compare()) {
    assert.equal(row.result,'Check identities');
    assert.equal(row.classic,row.v2);
    assert.match(row.discrepancies[0].v2,/2 possible staff IDs across dates/);
  }
  add(date,'T2','Second teacher','Sam Lee');
  assert.equal(compare()[0].result,'Check identities');
  add(date,'T1');
  assert.deepEqual(compare().map(r=>r.result),['Same counts','Same counts']);
});

async function sheet(type,filtered) {
  const book=new ExcelJS.Workbook();
  await book.xlsx.load(await workbook(type,filtered));
  return book;
}
test('Original Classic workbook reports preserve separate weekly and fairness figures',async()=>{
  for (const type of ['daily','matrix']) {
    const {days}=readHistorySheet(await sheet(type));
    assert.equal(days.length,1);
    assert.equal(days[0].relief,1);
    assert.equal(days[0].combined,1);
  }
  const weekly=readHistorySheet(await sheet('weekly'));
  assert.deepEqual(weekly.weeks,[{week:'2026-10-26',end:'2026-11-01',periods:3}]);
  assert.equal(weekly.days.length,0);
  const annual=readHistorySheet(await sheet('rPercent'));
  assert.equal(annual.ranking[0].basis,'Annual');
  assert.equal(annual.ranking[0].last,'2026-10-26');
  const source=classic();
  source.fairness.rows[0].lastReliefDate=null;
  const missing=new ExcelJS.Workbook();
  await missing.xlsx.load(await workbook('rPercent',false,source));
  const tab=missing.worksheets[0];
  assert.equal(tab.getCell('G2').value,null);
  assert.equal(readHistorySheet(missing).ranking[0].last,'');
  tab.getCell('G2').value='';
  assert.equal(readHistorySheet(missing).ranking[0].last,'');
  tab.getCell('G2').value={formula:'TODAY()',result:1};
  assert.throws(()=>readHistorySheet(missing),/formulas/);
  tab.getCell('G2').value=null;
  tab.getCell('C2').value=null;
  assert.throws(()=>readHistorySheet(missing),/plain values/);
  assert.equal(annual.days.length,0);
  const incorrect=await sheet('rPercent');
  incorrect.worksheets[0].getCell('D2').value=9;
  assert.throws(()=>readHistorySheet(incorrect),/annual percentage/);
  const repeated=await sheet('matrix');
  repeated.worksheets[0].getCell('A3').value=repeated.worksheets[0].getCell('A2').value;
  assert.throws(()=>readHistorySheet(repeated),/repeated names/);
});
test('Filtered exports, private reports, formulas and inconsistent totals are rejected',async()=>{
  const filtered=await sheet('matrix',true), privateReport=await sheet('absenceSummary');
  assert.throws(()=>readHistorySheet(filtered),/filters/);
  assert.throws(()=>readHistorySheet(privateReport),/by Date/);
  const book=await sheet('daily'),tab=book.worksheets[0];
  tab.getCell('E2').value=5;
  assert.throws(()=>readHistorySheet(book),/Cumulative/);
  tab.getCell('E2').value={formula:'1+0',result:1};
  assert.throws(()=>readHistorySheet(book),/formulas/);
});

test('A local comparison counts combined cover once and never assumes completed relief',async()=>{
  const {payload}=classic();
  payload.activityRows.push({...payload.activityRows[1],id:'second-combined-class',className:'Additional group'});
  const source=await historyJson(JSON.stringify(payload));
  const data={days:{[date]:{staff,absences:[]}},published:{[date]:[1,2].map(period=>({
    period,coverStaffId:'T',cover:staff[0].name,charge:period===2?0:1}))}};
  const compare=()=>compareHistory(source,summariseRange(data,date,date,{role:'admin'}))[0];
  assert.equal(compare().result,'Same counts');
  assert.equal(compare().status,'Hidden');
  assert.equal(compare().classic,'2 / 1');
  assert.equal(compare().classicAbsent,1);
  assert.equal(compare().recorded,0);
  payload.activityRows[1].status='completed';
  assert.equal((await historyJson(JSON.stringify(payload))).days[0].recorded,0);
  payload.activityRows.at(-1).status='completed';
  assert.equal((await historyJson(JSON.stringify(payload))).days[0].recorded,1);
  assert.doesNotMatch(JSON.stringify(source),/reason|Example A|completed/i);
  data.published[date].pop();
  assert.equal(compare().result,'Different counts');
  data.published[date][0].accountingUnconfirmed=true;
  assert.equal(compare().result,'V2 unavailable');
  delete data.published[date];
  assert.equal(compare().result,'V2 unavailable');
  source.days[0].coverage='partial';
  assert.equal(compare().result,'Check Classic coverage');
});
test('JSON handling checks wire size and revision, complete coverage, identity, and archive cutoff',async()=>{
  const {payload}=classic(),data=JSON.stringify(payload);
  const wire={data,schema:1,bytes:Buffer.byteLength(data),revision:payload.revision,today:date,encoding:'json-v1'};
  const compressed={...wire,encoding:'gzip-base64-v1',data:gzipSync(data).toString('base64')};
  const read=p=>historyJson(JSON.stringify(p));
  assert.deepEqual(await read(compressed),await read({ok:true,data:wire}));
  for (const invalid of [{...wire,revision:20},{...compressed,bytes:1},{...wire,unchanged:true},
    {...payload,coverage:[]},{...payload,archive:{readOnly:true,throughDate:'2026-10-29',id:'sample'}},
    {...payload,people:[]},{...payload,activityRows:payload.activityRows.concat(payload.activityRows)},
    {...payload,importedWeekly:[{...payload.importedWeekly[0],week:date}]}])
    await assert.rejects(read(invalid));
  payload.activityRows[0].status='unconfirmed';
  assert.equal((await read(payload)).days[0].unknown,1);
});

test('Equal counts cannot hide the wrong staff ID, period or lesson',async()=>{
  const {payload}=classic();
  const assignments=payload.activityRows.map((r,i)=>({cover:'Example A',coverStaffId:'T',period:i+1,charge:i?0:1}));
  const compare=async rows=>{
    const source=await historyJson(JSON.stringify(payload));
    return compareHistory(source,summariseRange({days:{[date]:{staff,absences:[]}},
      published:{[date]:rows}},date,date,{role:'admin'}))[0];
  };
  assert.equal((await compare(assignments)).result,'Same counts');
  for (const changes of [{period:4},{coverStaffId:'B',cover:'Example B'}]) {
    const result=await compare([{...assignments[0],...changes},assignments[1]]);
    assert.equal(result.result,'Different duties');
    assert.equal(result.discrepancies.length,2);
  }
  payload.activityRows[0].className='1A';
  assert.equal((await compare([{...assignments[0],className:'2B'},assignments[1]])).result,'Different duties');
  payload.people.find(p=>p.id==='T').name='New name';
  assert.equal((await compare(assignments)).result,'Check identities');
  payload.activityRows.push({...payload.activityRows[0],id:'disputed'});
  assert.equal((await compare(assignments)).result,'Check Classic coverage');
});

test('Original workbook keeps name counts distinct from duty identity and retains weekly source rows locally',async()=>{
  const {weeklyEvidence}=await import('../public/roster-history-evidence.js');
  const week=readHistorySheet(await sheet('weekly'));
  assert.equal(weeklyEvidence(week)[0].name,'Example A');
  assert.equal(weeklyEvidence(week)[0].periods,3);
  const source=readHistorySheet(await sheet('matrix'));
  const data={days:{[date]:{staff:structuredClone(staff),absences:[]}},
    published:{[date]:[1,2].map(period=>({cover:'Example B',coverStaffId:'B',period,charge:period===2?0:1}))}};
  const compare=()=>compareHistory(source,summariseRange(data,date,date,{role:'admin'}))[0];
  assert.equal(compare().result,'Different duties');
  assert.match(compare().scope,/names and counts only/);
  data.days[date].staff[1].name='Example A';
  assert.equal(compare().result,'Check identities');
  assert.ok(compare().discrepancies.some(r=>r.reason==='Ambiguous name'));
  data.published[date].push({...data.published[date][0]});
  assert.equal(compare().result,'V2 unavailable');
});

test('Original lesson receipts and reported absence periods remain local, with unknown periods and no private notes',async()=>{
  const {classicDuties,absenceEvidence,weeklyEvidence}=await import('../public/roster-history-evidence.js');
  const {payload}=classic();
  payload.activityRows.push({...payload.activityRows[1],id:'additional',className:'1A',groupName:'Blue',
    subject:'Art',source:'preserved',instructions:'Private'});
  payload.absenceRows.push({...payload.absenceRows[0],id:'second',periods:null});
  const source=await historyJson(JSON.stringify(payload));
  const data={days:{[date]:{staff,absences:[{staff:'B',periods:'1',note:'Private'}]}},published:{[date]:[]}};
  const summary=summariseRange(data,date,date,{role:'admin'});
  const proofs=classicDuties(source),reported=absenceEvidence(source,summary);
  assert.equal(source.days[0].combined,1);
  assert.equal(proofs.length,3);
  assert.equal(proofs[2].origin,'additional · preserved');
  assert.match(proofs[2].duty,/1A · Blue · Art/);
  assert.deepEqual(reported,[{date,teacher:'Example B (B)',reported:'1, 2 + unknown',
    v2Teacher:'Example B (B)',timetable:'1'}]);
  assert.equal(weeklyEvidence(source)[0].staff,'T');
  assert.doesNotMatch(JSON.stringify([proofs,reported,weeklyEvidence(source)]),/Private/);
  assert.doesNotMatch(JSON.stringify(source),/Example|Private|Blue|additional/);
});

test('A matching matrix name cannot conceal a different name on the publication',async()=>{
  const source=readHistorySheet(await sheet('matrix'));
  const data={days:{[date]:{staff:structuredClone(staff),absences:[]}},
    published:{[date]:[1,2].map(period=>({period,coverStaffId:'T',cover:'Example A',charge:period===2?0:1}))}};
  const compare=()=>compareHistory(source,summariseRange(data,date,date,{role:'admin'}))[0];
  assert.equal(compare().result,'Same counts');
  data.published[date][0].cover='Earlier label';
  assert.equal(compare().result,'Check identities');
  assert.ok(compare().discrepancies.some(r=>/Example A.*Published as Earlier label/.test(r.v2)));
  data.days[date].staff[0].name='Changed again';
  assert.equal(compare().result,'Check identities');
  assert.ok(compare().discrepancies.some(r=>/Changed again.*Published as Earlier label/.test(r.v2)));
  data.published[date][0].cover='Example A';
  const oldMatch=compare();
  assert.equal(oldMatch.result,'Check identities');
  assert.equal(oldMatch.discrepancies.length,1);
  assert.match(oldMatch.discrepancies[0].classic,/Example A/);
  assert.match(oldMatch.discrepancies[0].v2,/Changed again.*Published as Example A · 2 \/ 1/);
  data.published[date].pop();
  const changedCount=compare().discrepancies[0];
  assert.equal(changedCount.classic,'Example A · 2 / 1');
  assert.equal(changedCount.v2,'Changed again · Published as Example A · 1 / 0');
});

test('Compare absences by date and ID with each source label and its recorded periods',async()=>{
  const {absenceEvidence}=await import('../public/roster-history-evidence.js');
  const {payload}=classic();
  const row=payload.absenceRows[0];
  row.name='Old label';
  row.periods=[];
  const data={days:{[date]:{staff:[{id:'T',name:'Old label'},{id:'B',name:'New label'}],
    absences:[{staff:'T',periods:'2',note:'Private'}]}}};
  const compare=async (v2=data)=>{
    const source=await historyJson(JSON.stringify(payload));
    assert.doesNotMatch(JSON.stringify(source),/Old label|Private/);
    const rows=absenceEvidence(source,summariseRange(v2,date,date,{role:'admin'}));
    assert.doesNotMatch(JSON.stringify(rows),/Private/);
    return rows;
  };
  const [first,second]=await compare();
  assert.equal(first.reported,'None recorded');
  assert.match(first.teacher,/Example B \(B\).*Old label/);
  assert.equal(first.timetable,'No timetable entry');
  assert.equal(second.reported,'No Classic entry');
  assert.equal(second.v2Teacher,'Old label (T)');
  assert.equal(second.timetable,'2');
  assert.equal((await compare({days:{}}))[0].timetable,'Date unavailable');
  data.days[date].absences.push({staff:'B',periods:'0'});
  payload.absenceRows.push({...row,id:'more',periods:[0,39]});
  assert.equal((await compare())[0].reported,'0, 39');
  assert.equal((await compare())[0].v2Teacher,'New label (B)');
  row.periods=null;
  assert.equal((await compare())[0].reported,'0, 39 + unknown');
  payload.absenceRows.pop();
  payload.coverage[0].status='partial';
  const partial=await compare();
  assert.equal(partial[0].reported,'Unknown');
  assert.equal(partial[1].reported,'Classic coverage incomplete');
  const daily=readHistorySheet(await sheet('daily'));
  assert.deepEqual(absenceEvidence(daily,summariseRange(data,date,date,{role:'admin'})),[]);
});
