import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';

const source = await readFile(new URL('../roster-relay/Code.gs',import.meta.url),'utf8');
const manifest = JSON.parse(await readFile(new URL('../roster-relay/appsscript.json',import.meta.url),'utf8'));
const endpoint = 'https://gsis.gsps.edu.sg/v2/roster-mail';
const self = 'synthetic-relay@gsps.edu.sg';
const audience = 'fixture-only.apps.googleusercontent.com';
const now = Date.parse('2099-01-05T08:00:00+08:00');
const trigger = {triggerUid:'fixture-trigger'};
const sensitive = 'DO NOT LOG TEST DATA';
function report(overrides={}) {
  return {id:crypto.randomUUID(),date:'2099-01-05',subject:'Daily Updates',text:sensitive,
    bcc:['fixture1@gsps.edu.sg','fixture2@gsps.edu.sg'],expiresAt:now+90000,...overrides};
}

// The Apps Script runtime receives only local doubles. No real accounts,
// timers, network access or mail transport are available to this VM.
function fixture() {
  const properties = new Map(), posts = [], sent = [], logs = [], triggers = new Map();
  const state = {now,quota:50,locked:false,locks:0,unlocks:0,job:report(),claims:{aud:audience,
    email:self,email_verified:true,hd:'gsps.edu.sg',exp:Math.floor(now/1000)+3600}};
  const token = ()=>'test.' + Buffer.from(JSON.stringify(state.claims)).toString('base64url') + '.fixture';
  const props = {
    setProperty(key,value) {
      if (state.failWrite) throw Error(sensitive);
      properties.set(key,value);
      if (state.afterSave) state.afterSave();
      return this;
    },
    getProperty(key){return properties.get(key) ?? null;},
    deleteProperty(key){properties.delete(key);return this;},
  };
  const services={
    Date:class extends Date { static now(){ return state.now; } },
    PropertiesService:{getScriptProperties:()=>props},
    LockService:{getScriptLock:()=>({
      tryLock() {if(state.locked) return false;state.locked=true;state.locks++;return true;},
      releaseLock(){state.locked=false;state.unlocks++;},
    })},
    Utilities:{
      base64DecodeWebSafe:value=>Buffer.from(value,'base64url'),
      newBlob:buf=>({getDataAsString:()=>buf.toString()}),
    },
    ScriptApp:{
      getIdentityToken:()=>state.noIdentity?null:token(),
      getProjectTriggers:()=>[...triggers.values()],
      deleteTrigger:item=>triggers.delete(item.getUniqueId()),
      newTrigger(name) {return {
        timeBased(){return this;},everyMinutes(n){state.interval=n;return this;},
        create(){
          const item={getUniqueId:()=>trigger.triggerUid,getHandlerFunction:()=>name};
          triggers.set(trigger.triggerUid,item);
          return item;
        },
      };},
    },
    UrlFetchApp:{fetch(url,options){
      const body = JSON.parse(options.payload);
      posts.push({url,options,body});
      if (body.op===state.failRequest) throw Error(sensitive);
      const status = state.rejectOp===body.op ? 302 : 200;
      const data = body.op==='claim' ? {ok:true,job:state.job} : {ok:true};
      return {getResponseCode:()=>status,getContentText:()=>state.badResponse ? sensitive : JSON.stringify(data)};
    }},
    MailApp:{
      getRemainingDailyQuota(){return state.quota;},
      sendEmail(message){sent.push({...message});if(state.failMail) throw Error(sensitive);},
    },
    console:{log:(...args)=>logs.push(args),error:(...args)=>logs.push(args)},
    Logger:{log:(...args)=>logs.push(args)},
  };
  const relay=vm.createContext(services);
  vm.runInContext(source,relay);
  const setup=()=>relay.setupRosterMailRelay();
  const start=()=>relay.startRosterMailRelay();
  const stop=()=>relay.stopRosterMailRelay();
  const run=(event=trigger)=>relay.runRosterMailRelay(event);
  const arm=()=>{setup();start();};
  const bodies=()=>posts.map(p=>p.body);
  const lastStatus=()=>posts.at(-1)?.body.status;
  return {state,token,properties,logs,sent,triggers,posts,bodies,lastStatus,setup,start,arm,stop,run};
}

test('No trigger, install, HTTP or mail by default. Startup is explicit and revocable.',()=>{
  const {setup,start,stop,run,posts,state,sent,logs,properties,triggers}=fixture();
  assert.deepEqual([...triggers],[]);
  run();
  assert.throws(start);
  setup();
  run();
  assert.equal(properties.get('ROSTER_MAIL_PROJECT_AUDIENCE'),audience);
  assert.equal(posts.length,0);
  assert.equal(sent.length,0);
  start();start();
  assert.equal(triggers.size,1);
  assert.equal(state.interval,1);
  assert.equal(triggers.get(trigger.triggerUid).getHandlerFunction(),'runRosterMailRelay');
  run({triggerUid:'unregistered'});
  assert.equal(posts.length,0);
  state.locked=true;
  run();
  state.locked=false;
  assert.equal(posts.length,0);
  stop();run();
  assert.equal(triggers.size,0);
  assert.equal(posts.length,0);
  assert.equal(state.locks,state.unlocks);
  assert.deepEqual(logs,[]);
  assert.doesNotMatch(JSON.stringify([...properties]),/@|test\.|DO NOT LOG/);
  assert.equal(manifest.timeZone,'Asia/Singapore');
  assert.deepEqual([...manifest.oauthScopes].sort(),['openid',
    ...['userinfo.email','script.scriptapp','script.external_request','script.send_mail']
      .map(s=>'https://www.googleapis.com/auth/'+s)].sort());
  assert.deepEqual(manifest.urlFetchWhitelist,[endpoint]);
});

test('One authenticated claim, one private plain text delivery, accepted receipt. No stored or logged payloads.',()=>{
  const {state,token,logs,posts,properties,sent,arm,run,bodies}=fixture();
  arm();run();
  for (const {url,options} of posts) {
    assert.equal(url,endpoint);
    assert.equal(options.headers.Authorization,'Bearer '+token());
    assert.equal(options.method,'post');
    assert.equal(options.contentType,'application/json');
    assert.equal(options.followRedirects,false);
    assert.equal(options.muteHttpExceptions,true);
  }
  assert.deepEqual(bodies(),[{op:'claim'},{op:'ack',id:state.job.id,status:'accepted'}]);
  assert.equal(sent.length,1);
  assert.equal(sent[0].to,self);
  assert.equal(sent[0].bcc,state.job.bcc.join(','));
  assert.equal(sent[0].subject,state.job.subject);
  assert.equal(sent[0].body,state.job.text);
  assert.equal(sent[0].cc,undefined);
  assert.equal(sent[0].htmlBody,undefined);
  run();
  assert.equal(sent.length,1);
  assert.deepEqual(logs,[]);
  assert.doesNotMatch(JSON.stringify([...properties]),/@|test\.|DO NOT LOG/);
});

test('Empty queue and malformed envelopes cannot send. The relay rejects redirects and redacts exceptions.',()=>{
  for (const option of [{job:null},{job:report({id:'bad-id'})},{noIdentity:true},{rejectOp:'claim'},
    {badResponse:true},{failRequest:'claim'},{claims:{email:self,aud:'unrelated',email_verified:true}}]) {
    const {state,arm,run,logs,sent,posts}=fixture();
    arm();Object.assign(state,option);
    if (option.job===null) run();
    else assert.throws(run,e=>!e.message.includes(sensitive) && !e.message.includes(self));
    assert.equal(sent.length,0);
    assert.ok(posts.length<=1);
    assert.equal(state.locks,state.unlocks);
    assert.deepEqual(logs,[]);
  }
});

test('Bcc, subject, report and deadline errors stop the entire job before sending',()=>{
  const cases=[
    {bcc:[]},{bcc:['external@example.test']},{bcc:['a@gsps.edu.sg,other@gsps.edu.sg']},
    {bcc:['a@gsps.edu.sg\r\nCc: x@gsps.edu.sg']},{bcc:[self]},{bcc:['aa@gsps.edu.sg','AA@gsps.edu.sg']},
    {bcc:['double..dot@gsps.edu.sg']},{bcc:[42]},{bcc:['a.@gsps.edu.sg']},
    {bcc:Array.from({length:50},(_,i)=>'person'+i+'@gsps.edu.sg')},
    {subject:'update\nBcc: hello'},{subject:''},{subject:'x'.repeat(181)},{text:''},{text:123},
    {expiresAt:now},{expiresAt:now-1},{expiresAt:'non-numeric'},
    {date:'2099-01-04'},{date:'2099-01-06'},{date:'2099-02-31'},
  ];
  for (const change of cases) {
    const {state,arm,run,logs,sent,lastStatus}=fixture();
    state.job=report(change);
    arm();run();
    assert.equal(lastStatus(),'blocked',JSON.stringify(change));
    assert.equal(sent.length,0);
    assert.deepEqual(logs,[]);
  }
});

test('Quota includes the To address. A very short valid deadline works and is rechecked after reserving the ID.',()=>{
  const {state,arm,run,lastStatus,sent}=fixture();
  arm();
  state.job=report({bcc:Array.from({length:49},(_,i)=>'person'+i+'@gsps.edu.sg')});
  state.quota=49;run();
  assert.equal(lastStatus(),'blocked');
  state.quota=50;run();
  assert.equal(sent.length,0);
  state.now=Date.parse('2099-01-05T23:59:59.900+08:00');
  state.job=report({expiresAt:state.now+100});
  run();
  assert.equal(lastStatus(),'accepted');
  assert.equal(sent.length,1);
  state.job=report({expiresAt:state.now+1});
  state.afterSave=()=>state.now+=2;
  run();
  assert.equal(lastStatus(),'blocked');
  assert.equal(sent.length,1);
});

test('Uncertain submission, storage failure and lost acknowledgement never cause automatic replay.',()=>{
  for (const failure of [{failMail:true},{failRequest:'ack'},{failWrite:true}]) {
    const {arm,run,logs,state,sent,lastStatus}=fixture();
    arm();Object.assign(state,failure);
    if (failure.failRequest) assert.throws(run,e=>!e.message.includes(sensitive));
    else run();
    if (failure.failMail) assert.equal(lastStatus(),'uncertain');
    if (failure.failWrite) assert.equal(lastStatus(),'blocked');
    assert.equal(sent.length,failure.failWrite?0:1);
    state.failRequest=null;
    run();
    assert.equal(sent.length,failure.failWrite?0:1);
    assert.equal(state.locks,state.unlocks);
    assert.deepEqual(logs,[]);
  }
});

test('Maximum Worker subject and recipient set stay intact. A short deadline may reach Singapore midnight but never beyond.',()=>{
  const {state,arm,run,lastStatus,sent}=fixture();
  arm();
  const subject='S'.repeat(180)+' | '+state.job.date;
  const bcc=Array.from({length:49},(_,i)=>'person'+i+'@gsps.edu.sg');
  state.job=report({subject,bcc});
  run();
  assert.equal(lastStatus(),'accepted');
  assert.equal(sent[0].subject,subject);
  assert.equal(sent[0].bcc.split(',').length,49);
  state.now=Date.parse('2099-01-05T23:59:59.500+08:00');
  state.job=report({expiresAt:state.now+501});
  run();
  assert.equal(lastStatus(),'blocked');
  assert.equal(sent.length,1);
});

test('An unverified or non-school execution identity cannot arm this project',()=>{
  for (const changes of [{email:'test@other.example'},{email_verified:false},
    {hd:'other.example'},{aud:'wrong-audience'}]) {
    const {state,setup,triggers,posts,logs}=fixture();
    Object.assign(state.claims,changes);
    assert.throws(setup);
    assert.equal(triggers.size,0);
    assert.equal(posts.length,0);
    assert.deepEqual(logs,[]);
  }
});

test('Even if a provider accepts mail and recording acceptance fails, a duplicate job never reaches MailApp twice',()=>{
  const {arm,run,state,lastStatus,sent}=fixture();
  arm();
  state.afterSave=()=>{state.failWrite=true;};
  run();
  assert.equal(lastStatus(),'accepted');
  assert.equal(sent.length,1);
  state.failWrite=false;
  run();
  assert.equal(lastStatus(),'uncertain');
  assert.equal(sent.length,1);
});
