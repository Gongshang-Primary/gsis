import assert from 'node:assert/strict';
import test from 'node:test';
import {school,date} from './roster-morning-school.mjs';
function start(t,opts={}){
 const s=school(t,opts);
 s.apply(s.move);
 assert.equal(s.jobs().length,0,'Apply alone must be silent');
 s.absence(opts.periods,opts.cover);
 return s;
}
const names=p=>p.messages.map(m=>m.name.replace('Fixture ','')).sort();
const queued=s=>s.jobs().map(j=>j.recipient.id).sort();
const desired=['both','cover','move'];
const correction=l=>l.subject==='Drama'?{...l,periods:'9'}:l;
const original=l=>l.subject==='Drama'?{...l,periods:'2'}:l;
const visible=(s,id,release)=>s.daily(id,{publication:release.id}).daily;
const lesson=(d,p)=>d.modified.cells[p][0];
const countAck=s=>s.sql.exec('SELECT COUNT(*) AS n FROM wa_ack')[0].n;
const hold=s=>s.sql.exec("UPDATE wa_jobs SET status='accepted',payload=NULL WHERE status='queued'");
test('Apply is visible without release and actual service previews do not publish or send',async t=>{
 const s=start(t);
 assert.equal(lesson(s.daily('move').daily,7),'Art');
 assert.equal(s.daily('move').daily.baseline.cells[6][0],'Art');
 const revision=s.revision();
 await s.preview();
 assert.equal(s.revision(),revision);
 assert.equal(s.read().archive.length,0);
 assert.equal(s.jobs().length,0);
 assert.equal(countAck(s),0);
});
test('Daily Notify scopes four cohorts, masks full absentees and redacts review',async t=>{
 const s=start(t),p=await s.preview('duty');
 assert.doesNotMatch(JSON.stringify(p.messages),/Private reason|Private instruction|8000000|@gsps/);
 assert.deepEqual(names(p),desired);
 assert.deepEqual(names(await s.preview(undefined,'all')),desired);
 assert.match(p.messages.find(r=>r.name==='Fixture both').summary,/P4|relief/i);
});
test('Only three queue rows, one per teacher, one dated link, no external actions',async t=>{
 const s=start(t),p=await s.preview();
 s.publish(p.release);
 assert.deepEqual(queued(s),desired);
 for(const j of s.jobs()){
   const links=Object.entries(j.fields).filter(([k])=>k.endsWith('_url'));
   assert.equal(links.length,1);
   assert.ok(links[0][1].includes(date)&&links[0][1].includes(p.release.id));
   assert.doesNotMatch(JSON.stringify(j.fields),/Private reason|Private instruction|@gsps|8000000/);
 }
 assert.equal(countAck(s),0);
});
test('Timetable only teacher obtains one review with zero duties, one idempotent acknowledgement and no private data',async t=>{
 const s=start(t),p=await s.preview();
 s.publish(p.release);
 const info=s.own('move');
 assert.equal(info?.publication,p.release.id);
 assert.deepEqual(info.periods,[]);
 assert.equal(info.acknowledged,false);
 const daily=visible(s,'move',p.release);
 assert.equal(lesson(daily,7),'Art');
 assert.equal(daily.baseline.cells[6][0],'Art');
 assert.doesNotMatch(JSON.stringify([daily,info]),/Private reason|Private instruction|Drama|Science|@gsps/);
 const a=await s.ack('move',p.release.id);
 assert.equal(a.acknowledged,true);
 assert.deepEqual(await s.ack('move',p.release.id),a);
 assert.equal(countAck(s),1);
 assert.equal(s.own('move').acknowledged,true);
});
test('Officer sees three current status rows with permissioned, identical audience',async t=>{
 const s=start(t),p=await s.preview();s.publish(p.release);
 const rows=(await s.call('dailyNotices',{},'duty')).messages;
 assert.deepEqual(rows.map(r=>r.id).sort(),desired);
});
for(const [periods,include] of [['10-11',false],['10',true],['11',true],['1',true]]){
 test('Moved Music P10 to P11, partial absence '+periods+' visible change '+include,async t=>{
 const s=start(t,{periods});
 assert.equal(names(await s.preview()).includes('skip'),include);
 });
}
test('Manager scopes, wrong account, wrong release, hidden date and missing link all refuse',async t=>{
 const s=start(t);
 await assert.rejects(s.preview('still'),{status:403});
 const p=await s.preview();s.publish(p.release);
 await assert.rejects(s.call('dailyNotices',{},'both'),{status:403});
 for(const id of ['still','skip','away','outsider'])await assert.rejects(s.ack(id,p.release.id),{status:409});
 await assert.rejects(s.ack('both',crypto.randomUUID()),{status:409});
 s.contact('both',{email:'replacement@gsps.edu.sg'});
 for(const id of ['both','replacement'])await assert.rejects(s.ack(id,p.release.id),{status:409});
 const data=s.read();data.visibility[date]=false;s.write(data);
 await assert.rejects(s.ack('cover',p.release.id),{status:409});
 assert.equal(countAck(s),0);
});
for(const [label,change] of [['changed later period',correction],['returned to baseline',original]])test('Owed correction after acknowledgement, '+label,async t=>{
 const s=start(t),p=await s.preview();s.publish(p.release);
 await s.ack('both',p.release.id);
 await s.ack('cover',p.release.id);
 hold(s);
 assert.deepEqual(names(await s.preview()),[]);
 s.apply(change);
 const next=await s.preview();
 assert.deepEqual(names(next),['both']);
 s.publish(next.release);
 assert.equal(s.own('both').acknowledged,false);
 assert.equal(s.own('cover').acknowledged,true);
 await assert.rejects(s.ack('both',p.release.id),{status:409});
 assert.equal((await s.ack('both',next.release.id)).acknowledged,true);
});
test('Normal relief preview and receipt survive no changed timetable',async t=>{
 const s=school(t);s.absence();
 const p=await s.preview();
 assert.deepEqual(names(p),['both','cover']);
 s.publish(p.release);
 assert.deepEqual(queued(s),['both','cover']);
 assert.equal((await s.ack('both',p.release.id)).acknowledged,true);
});
test('Prior day preview cannot promise today for a future date',async t=>{
 const s=start(t,{day:'2027-01-03',clock:'16:00'});
 const p=await s.preview();s.publish(p.release);
 assert.equal(s.jobs().some(j=>j.templateKey==='stapler_timetable'),false);
});
test('Publication with no relief still needs changed school timetable notices and receipts',async t=>{
 const s=start(t,{cover:false}),p=await s.preview();
 s.publish(p.release);
 assert.deepEqual(queued(s),['both','move']);
 assert.equal((await s.ack('move',p.release.id)).acknowledged,true);
});
test('Preview cannot cross duty officer or disabled dispatch boundaries',async t=>{
 const s=start(t);
 const p=await s.preview('duty');
 assert.throws(()=>s.publish(p.release),{status:409});
 s.sql.exec("UPDATE wa_settings SET enabled=0");
 await assert.rejects(s.preview(),{status:409});
 assert.throws(()=>s.publish(p.release,'duty'),{status:409});
 assert.equal(s.jobs().length,0);
});
test('A distinct current active Contacts owner is needed on the dated comparison',async t=>{
 const s=start(t);
 s.contact('move',{mobile:'8000004'});
 const p=await s.preview();
 assert.ok(!names(p).includes('move'));
 assert.ok(p.skipped.some(row=>row.name==='Fixture move'),'shared number is explainable');
 assert.doesNotMatch(JSON.stringify(p.skipped),/8000004|@gsps/);
});
test('No timetable template available before an explicit category is wired',async t=>{
 const s=start(t),state=await s.call('state');
 assert.ok(state.categories.some(c=>c.key==='stapler_timetable'));
 s.category(false);
 const off=await s.preview();
 assert.ok(!names(off).includes('move'));
 assert.ok(off.skipped.some(row=>row.name==='Fixture move'&&/category|disabled|off/i.test(row.reason)));
 s.category();
 assert.deepEqual(names(await s.preview()),desired);
});
