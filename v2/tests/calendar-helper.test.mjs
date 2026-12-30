import test from 'node:test';
import assert from 'node:assert/strict';
import { calendarHelper } from '../server/calendar-helper.mjs';
import { controls } from '../server/suite-calendar-targets.mjs';

function example(t) {
  let revision = 1;
  const staff = 'admin@gsps.edu.sg', helper = 'service@gsps.edu.sg', origin = 'https://school.example';
  const publication = { events: [{id:crypto.randomUUID(),title:'Demo',start:'2025-01-01',end:'2025-01-01',audience:'Staff'}] };
  let data = { years:{2025:{ published:publication }} };
  const storage = new Map();
  const auth = {user:{role:'admin',email:staff},sessionId:'one'};
  const school = {
    env:{ GOOGLE_CLIENT_ID:'demo', CALENDAR_HELPER_EMAIL:helper, CALENDAR_CLIENT_SECRET:'test-only' },
    lookupSession:()=>auth.user,
    ctx:{storage:{get:k=>storage.get(k),put:(k,v)=>storage.set(k,v),transactionSync:f=>f()}},
    sql:{exec:()=>[{revision,data:JSON.stringify(data)}]},
    suite:{role:()=>auth.user.role,run:(module,action,user,body)=>{
      assert.equal(user.email,staff);
      data = controls(body.data.calendarControl,data,user);
      return {data,revision:++revision};
    }},
    calendarChanged:()=>{},
  };
  const request = new Request(origin+'/calendar/api/helper',{headers:{Origin:origin,'X-Requested-With':'XMLHttpRequest'}});
  const call = body => calendarHelper(school,auth,request,{expectedActor:auth.user.email,year:'2025',target:'school',revision,operation:'preview',...body});
  const writes=[],items=[];
  const transport = t.mock.method(globalThis,'fetch',async (url,options={})=>{
    url=String(url);
    if (url.includes('oauth2.googleapis.com/token')) return Response.json({
      access_token:'test-access',refresh_token:'test-refresh',expires_in:3600,
      scope:'openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/calendar.events',
    });
    if (url.includes('userinfo')) return Response.json({email:helper,email_verified:true,hd:'gsps.edu.sg'});
    assert.match(url,/googleapis.com\/calendar\/v3\/calendars\//);
    if (!options.method || options.method==='GET') return Response.json({accessRole:'writer',summary:'School',items});
    assert.match(url,/sendUpdates=none/);
    writes.push(options.method);
    if (options.method==='POST') {
      const event=JSON.parse(options.body);
      items.push({...event,etag:'v1'});
      return Response.json(event);
    }
    assert.equal(new Headers(options.headers).get('if-match'),'v1');
    items.pop();
    return new Response(null,{status:204});
  });
  const connect = async ()=>{
    auth.user = {email:helper,role:'user'};
    assert.deepEqual(await call({operation:'connect',code:'demo'}),{connected:true});
    auth.user = {email:staff,role:'admin'};
  };
  const grants = () => transport.mock.calls
    .filter(({ arguments: [url] }) => String(url) === 'https://oauth2.googleapis.com/token')
    .map(({ arguments: [, options] }) => {
      const fields = new URLSearchParams(options.body);
      return [fields.get('grant_type'), fields.get('client_id')];
    });
  return {call,connect,writes,items,auth,publication,school,grants,data:()=>data};
}

test('Only Helper may connect and only the signed in administrator may review',async t=>{
  const {call,connect,writes,auth}=example(t);
  await assert.rejects(call({operation:'connect',code:'demo'}),/Only the configured/);
  await assert.rejects(call({}),/Connect the school Helper/);
  await connect();
  await assert.rejects(call({expectedActor:'someone'}),/Sign in/);
  auth.user.role='power';
  await assert.rejects(call({}),/Administrator/);
  assert.deepEqual(writes,[]);
});
test('Review and send only published events, with explicit deletion and staff attribution',async t=>{
  const {call,connect,writes,items,publication,data,auth}=example(t);
  await connect();
  assert.deepEqual((await call({target:'parent'})).rows,[]);
  const preview = await call({});
  assert.equal(preview.rows[0].action,'Create');
  assert.doesNotMatch(JSON.stringify(preview),/test-refresh|test-access|extendedProperties/);
  const apply = {operation:'apply',reviewId:preview.reviewId,remove:false};
  await assert.rejects(call({...apply,target:'parent'}),/review again/);
  assert.equal((await call({...apply,event:{summary:'Forged'}})).completed,1);
  assert.equal(items[0].summary,'Demo');
  assert.equal(data().lastSync.school.by,auth.user.email);
  await assert.rejects(call(apply),/review again/);
  data().years[2025].published.events=[];
  const removal = await call({});
  assert.equal(removal.rows[0].action,'Remove');
  await assert.rejects(call({...apply,reviewId:removal.reviewId}),/review again/);
  assert.deepEqual(writes,['POST']);
  const reviewed = await call({});
  items[0].etag='v2';
  await assert.rejects(call({...apply,reviewId:reviewed.reviewId,remove:true}),/review again/);
  items[0].etag='v1';
  assert.equal((await call({...apply,reviewId:(await call({})).reviewId,remove:true})).completed,1);
  assert.deepEqual(writes,['POST','DELETE']);
});

test('Helper uses the selected OAuth client for consent and refresh, and rejects a previous grant', async t => {
  const { call, connect, school, grants, writes } = example(t);
  await connect();
  await call({});
  assert.deepEqual(grants(), [['authorization_code', 'demo'], ['refresh_token', 'demo']]);

  school.env.CALENDAR_CLIENT_ID = 'calendar-only';
  await assert.rejects(call({}), /Connect the school Helper/);
  assert.equal(grants().length, 2);
  await connect();
  await call({});
  assert.deepEqual(grants().slice(2), [
    ['authorization_code', 'calendar-only'],
    ['refresh_token', 'calendar-only'],
  ]);
  assert.equal(school.env.GOOGLE_CLIENT_ID, 'demo');

  delete school.env.CALENDAR_CLIENT_ID;
  await assert.rejects(call({}), /Connect the school Helper/);
  assert.equal(grants().length, 4);
  assert.deepEqual(writes, []);
});
