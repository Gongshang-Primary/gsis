import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setupDispatch, catalogue } from '../server/wa.mjs';
import { account, sender, displayNumber, graph } from '../server/wa-provider.mjs';
import { venueApprovalTemplate, venueCancellationTemplate } from '../server/wa-catalog.mjs';
import { reviewVenueTemplates } from '../server/wa-venue-review.mjs';

const now=Date.parse('2027-01-02T11:48:00+08:00'), age=3600000;
const other={name:'other',language:'en_GB',status:'APPROVED',category:'UTILITY',components:[{type:'BODY',text:'Existing.'}]};
const saved=[other,...[venueApprovalTemplate,venueCancellationTemplate].map(t=>({...t,status:'PENDING'}))];
const approved=saved.map(t=>({...t,status:'APPROVED'}));
function fixture(t) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql={exec:(q,...args)=>db.prepare(q).all(...args)};
  setupDispatch(sql);
  const run=sql.exec;
  const school={v2Workspace:true,sql,env:{WHATSAPP_ACCESS_TOKEN:'test'}};
  run('UPDATE wa_settings SET enabled=1,updatedAt=?,catalog=?',now-age,JSON.stringify(saved));
  run('UPDATE wa_connection SET checkedAt=?,problem=?',now-age,'');
  run('INSERT OR REPLACE INTO wa_preferences(id,settings) VALUES(1,?)',JSON.stringify({enabled:['venue_booking'],revision:5}));
  const calls=[];
  const meta=async (url,options)=>{
    assert.equal(options.method || 'GET','GET');
    calls.push(url.pathname);
    if(url.href.startsWith(graph+sender+'?'))
      return Response.json({id:sender,display_phone_number:displayNumber,status:'CONNECTED'});
    assert.equal(url.origin+url.pathname,graph+account+'/message_templates');
    return Response.json({data:approved.toReversed()});
  };
  const check=(send=meta)=>reviewVenueTemplates(school,send,now);
  const state=()=>run('SELECT * FROM wa_settings')[0];
  const queue=()=>run("INSERT INTO wa_jobs(id,status) VALUES('unrelated','queued')");
  return {school,check,run,calls,meta,state,queue};
}

test('An idle enabled V2 school checks the sender and reconciles only matching Venues approvals',async t=>{
  const {school,check,state,run,calls}=fixture(t);
  const before=run('SELECT * FROM wa_preferences');
  await check();
  assert.equal(calls.length,2);
  assert.deepEqual(JSON.parse(state().catalog),approved);
  assert.equal(state().updatedAt,now);
  assert.equal(state().enabled,1);
  assert.deepEqual(run('SELECT * FROM wa_preferences'),before);
  assert.deepEqual(run('SELECT * FROM wa_jobs'),[]);
  assert.deepEqual(catalogue(school.sql).filter(t=>t.preferred).map(t=>t.key).sort(),['venue_approval','venue_cancellation']);
  await check();
  assert.equal(calls.length,2);
});

test('A restart preserves the claim, previous jobs and the right to check a newer catalogue',async t=>{
  const {school,check,run,calls,meta,state}=fixture(t);
  run("INSERT INTO wa_jobs(id,status) VALUES('prior','blocked'),('older','rejected')");
  const jobs=run('SELECT * FROM wa_jobs');
  await check(async(url,options)=>url.pathname.endsWith('/message_templates') ? Response.json({data:saved}) : meta(url,options));
  assert.equal(calls.length,1);
  const restarted={sql:school.sql,env:school.env,v2Workspace:true};
  await reviewVenueTemplates(restarted,meta,now+age);
  assert.equal(calls.length,1);
  assert.deepEqual(JSON.parse(state().catalog),saved);
  run('UPDATE wa_settings SET updatedAt=?',now+age+1);
  await reviewVenueTemplates(restarted,meta,now+2*age);
  assert.equal(calls.length,3);
  assert.deepEqual(JSON.parse(state().catalog),approved);
  assert.deepEqual(run('SELECT * FROM wa_jobs'),jobs);
});

for(const change of ['legacy','dispatch','venues','sender','queued','sending','missing catalogue','unchecked','fresh','no credential']) {
  test('No provider calls when ineligible · '+change,async t=>{
    const {school,check,run,calls,state}=fixture(t);
    if(change==='legacy') school.v2Workspace=false;
    if(change==='dispatch') run('UPDATE wa_settings SET enabled=0');
    if(change==='venues') run('UPDATE wa_preferences SET settings=?',JSON.stringify({enabled:[]}));
    if(change==='sender') run("UPDATE wa_connection SET problem='check sender'");
    if(change==='queued'||change==='sending') run("INSERT INTO wa_jobs(id,status) VALUES('q',?)",change);
    if(change==='missing catalogue') run('UPDATE wa_settings SET catalog=NULL');
    if(change==='unchecked') run('UPDATE wa_connection SET checkedAt=NULL');
    if(change==='fresh') run('UPDATE wa_settings SET updatedAt=?',now-100);
    if(change==='no credential') school.env={};
    const original=state();
    await check();
    assert.deepEqual(calls,[]);
    assert.deepEqual(state(),original);
  });
}

for (const change of ['body','link','language','other template','extra template','duplicate','missing','pending','category','incomplete','sender','offline']) {
  test('Keep previous catalogue for '+change,async t=>{
    const {check,state,meta,run}=fixture(t);
    const data=structuredClone(approved);
    if(change==='body') data[1].components[0].text+=' Changed';
    if(change==='link') data[2].components[1].buttons[0].url+='x';
    if(change==='language') data[2].language='en_US';
    if(change==='other template') data[0].status='PAUSED';
    if(change==='extra template') data.push({...other,name:'extra'});
    if(change==='duplicate') data[0]=data[1];
    if(change==='missing') data.pop();
    if(change==='pending') data[1].status='PENDING';
    if(change==='category') data[1].category='MARKETING';
    let requests=0;
    const send=async(url,opts)=>{
      requests++;
      if(change==='offline') throw Error('Offline');
      if(requests===1) return change==='sender'?Response.json({id:sender,status:'DOWN'}):meta(url,opts);
      return Response.json({data,...(change==='incomplete'?{paging:{next:'more'}}:{})});
    };
    const original=state();
    await check(send);
    assert.equal(requests,change==='offline'||change==='sender'?1:2);
    assert.deepEqual(state(),original);
    assert.deepEqual(run('SELECT * FROM wa_jobs'),[]);
    await check(send);
    assert.ok(requests<=2,'No immediate retry');
  });
}

for(const change of ['queued','new catalogue','dispatch','category','category revision','connection']) {
  test('A change during the Meta read wins · '+change,async t=>{
    const {check,run,meta,state,queue}=fixture(t);
    let atCommit;
    await check(async(url,opts)=>{
      if(url.pathname.endsWith('/message_templates')){
        if(change==='queued') queue();
        if(change==='new catalogue') run("UPDATE wa_settings SET updatedAt=?,catalog='[]'",now+1);
        if(change==='dispatch') run('UPDATE wa_settings SET enabled=0');
        if(change==='category') run('UPDATE wa_preferences SET settings=?',JSON.stringify({enabled:[],revision:6}));
        if(change==='category revision') run('UPDATE wa_preferences SET settings=?',JSON.stringify({enabled:['venue_booking'],revision:6}));
        if(change==='connection') run('UPDATE wa_connection SET generation=generation+1');
        atCommit=state();
      }
      return meta(url,opts);
    });
    assert.deepEqual(state(),atCommit);
  });
}
