import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../venue-relay/Code.gs',import.meta.url),'utf8');
const manifest = JSON.parse(await readFile(new URL('../venue-relay/appsscript.json',import.meta.url),'utf8'));
const url = 'https://gsis.gsps.edu.sg/v2/venue-mail';
const audience = 'fixture.apps.googleusercontent.com';
const owner = 'owner@gsps.edu.sg';

const message = `Alex wishes to book a venue requiring your approval:
Venue: Lab
Date (Day): 6 Jan 2027 (Wed)
Time: From P4 09:00 to P6 10:30

Sign into GSiS Venue to review this booking.
https://gsis.gsps.edu.sg/v2/venues/?booking=venue_1`;

function fixture(override={}, fail=false) {
  const props = new Map([['VENUE_MAIL_TRIGGER_ID','42'],['VENUE_MAIL_PROJECT_AUDIENCE',audience]]);
  const sent=[], posts=[], job={id:crypto.randomUUID(),to:owner,text:message,
    expiresAt:Date.now()+60000,...override};
  const identity={email:'relay@gsps.edu.sg',aud:audience,email_verified:true};
  const token = 'test.'+Buffer.from(JSON.stringify(identity)).toString('base64url')+'.fixture';
  const relay=vm.createContext({
    PropertiesService:{getScriptProperties:()=>({
      getProperty:key=>props.get(key), setProperty:(key,value)=>props.set(key,value)
    })},
    LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})},
    Utilities:{base64DecodeWebSafe:s=>Buffer.from(s,'base64url'),newBlob:b=>({getDataAsString:()=>b.toString()})},
    ScriptApp:{getIdentityToken:()=>token},
    UrlFetchApp:{fetch(to,options){
      assert.equal(to,url);
      assert.equal(options.followRedirects,false);
      const body=JSON.parse(options.payload);
      posts.push(body);
      return {getResponseCode:()=>200,getContentText:()=>JSON.stringify({ok:true,job:posts.length<=3?job:null})};
    }},
    MailApp:{getRemainingDailyQuota:()=>25,sendEmail(msg){sent.push({...msg});if(fail)throw Error('private');}},
  });
  vm.runInContext(source,relay);
  relay.runVenueMailRelay({triggerUid:'other'});
  assert.equal(posts.length,0);
  relay.runVenueMailRelay({triggerUid:'42'});
  assert.doesNotMatch(JSON.stringify([...props]),/@|Lab|private/);
  return {sent,acks:posts.filter(p=>p.op==='ack').map(a=>a.status)};
}

test('Dedicated Venues script delivers a single owner notice once, even for duplicate claims',()=>{
  assert.deepEqual(manifest.urlFetchWhitelist,[url]);
  const {sent,acks}=fixture();
  assert.equal(sent.length,1);
  assert.deepEqual(sent[0],{to:owner,subject:'GSiS Venues approval needed',body:message});
  assert.deepEqual(acks,['accepted','accepted']);
});

test('Isolated script rejects invalid recipients and stale claims and never retries an uncertain delivery',()=>{
  for(const input of [{to:'external@example.com'},{to:'x@gsps.edu.sg,y@gsps.edu.sg'},{expiresAt:0},{text:'unexpected'},
    {text:message.replace('gsis.gsps.edu.sg','example.com')},{text:message.replace('Lab','Lab\nextra')}]){
    assert.deepEqual(fixture(input),{sent:[],acks:['blocked','blocked']});
  }
  const {sent,acks}=fixture({},true);
  assert.equal(sent.length,1);
  assert.deepEqual(acks,['uncertain','uncertain']);
});

test('Relay accepts only known timetable cancellation reasons and uses a cancellation subject',()=>{
  const retired=message.replace(/^.+/,'Your venue booking was cancelled because the room is no longer available. Please book another room.');
  assert.deepEqual(fixture({text:retired}).sent,[{to:owner,subject:'GSiS Venues booking cancelled',body:retired}]);
  assert.deepEqual(fixture({text:retired.replace('available','approved')}).sent,[]);
  for (const source of ['baseline','suspended']) {
    const text=message.replace(/^.+/, 'Your venue booking was cancelled because the '+source+' timetable requires the room.');
    const {sent,acks}=fixture({text});
    assert.deepEqual(sent,[{to:owner,subject:'GSiS Venues booking cancelled',body:text}]);
    assert.deepEqual(acks,['accepted','accepted']);
    assert.deepEqual(fixture({text:text.replace(source,'unknown')}),{sent:[],acks:['blocked','blocked']});
  }
});
for(const [heading,label] of [['Your venue booking is confirmed.','confirmed'],
  ['Alex has a confirmed venue booking.','confirmed'],['Your venue booking was cancelled.','cancelled']]){
  test('Relay only accepts the reviewed booking message: '+heading,()=>{
    const text=message.replace(/^.+/,heading);
    const {sent,acks}=fixture({text});
    assert.deepEqual(sent,[{to:owner,subject:'GSiS Venues booking '+label,body:text}]);
    assert.deepEqual(acks,['accepted','accepted']);
    assert.deepEqual(fixture({text},true).acks,['uncertain','uncertain']);
    assert.deepEqual(fixture({text:'Extra\n'+text}).acks,['blocked','blocked']);
  });
}
test('A withdrawn request is distinct from cancelling a confirmed booking',()=>{
  const text=message.replace(/^.+/,'Your venue booking request was withdrawn.');
  assert.deepEqual(fixture({text}).sent,[{to:owner,subject:'GSiS Venues request withdrawn',body:text}]);
});
