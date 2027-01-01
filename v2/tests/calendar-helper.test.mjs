import test from 'node:test';
import assert from 'node:assert/strict';
import { calendarHelper } from '../server/calendar-helper.mjs';
import { controls } from '../server/suite-calendar-targets.mjs';
import { apply, view } from '../server/suite-calendar.mjs';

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
      return {data:view(data,user),revision:++revision};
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
    if (options.method === 'PATCH') {
      const change = JSON.parse(options.body);
      Object.assign(items[0],change);
      return Response.json(items[0]);
    }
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

test('Only Helper may connect and only signed in Calendar editors may review',async t=>{
  const {call,connect,writes,auth}=example(t);
  await assert.rejects(call({operation:'connect',code:'demo'}),/Only the configured/);
  await assert.rejects(call({}),/Connect the school Helper/);
  await connect();
  await assert.rejects(call({expectedActor:'someone'}),/Sign in/);
  for (const role of ['user', 'parent-cal']) {
    auth.user.role = role;
    await assert.rejects(call({}), /Calendar editor/);
    await assert.rejects(call({operation:'apply'}), /Calendar editor/);
  }
  assert.deepEqual(writes,[]);
});
test('Power Users sync published events through Helper without access to settings or private controls', async t => {
  const { call, connect, auth, school, data, writes, publication } = example(t);
  await connect();
  auth.user.role = 'power';
  publication.events[0].audience = 'Staff and parents';
  publication.events[0].parentText = 'Parent event';
  await assert.rejects(call({ operation:'connect', code:'demo' }), /Only the configured/);
  assert.throws(() => controls({ action:'settings' }, data(), auth.user), /administrators/);
  const preview = await call({});
  const send = { operation:'apply', reviewId:preview.reviewId, remove:false, only:0 };
  school.suite.role = () => 'user';
  await assert.rejects(call(send), /Calendar editor/);
  assert.deepEqual(writes, []);
  school.suite.role = () => 'power';
  assert.equal((await call(send)).completed, 1);
  assert.equal(data().lastSync.school.by, auth.user.email);
  const visible = view(data(), auth.user);
  assert.equal(visible.lastSync.school.completed, 1);
  assert.equal(visible.lastSync.school.by, undefined);
  assert.equal(visible.usedTargets, undefined);
  assert.deepEqual(apply(visible, data(), auth.user).lastSync, data().lastSync);
  visible.lastSync.school.completed = 0;
  assert.throws(() => apply(visible, data(), auth.user), /Calendar settings/);
  const parent = await call({ target:'parent' });
  assert.equal((await call({ ...send, target:'parent', reviewId:parent.reviewId })).completed, 1);
  assert.deepEqual(writes, ['POST','POST']);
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

test('one reviewed event can be synced and removed without sending the surrounding batch', async t => {
  const {call,connect,writes,items,publication,data} = example(t);
  await connect();
  const original = publication.events[0];
  for (let i = 0; i < 51; i++)
    publication.events.push({...original, id:crypto.randomUUID(), title:'Another ' + i});
  const trial = {...original, id:crypto.randomUUID(), title:'Sync trial', start:'2025-12-31', end:'2025-12-31'};
  publication.events.push(trial);
  const apply = async (only, remove = false) => call({
    operation:'apply', reviewId:(await call({})).reviewId, only, remove,
  });
  for (const invalid of [null, -1, 53, 0.1, '0']) await assert.rejects(apply(invalid), /review again/);
  assert.deepEqual(writes, []);
  assert.equal((await apply(52)).completed, 1);
  assert.deepEqual(items.map(i => i.summary), ['Sync trial']);
  data().years[2025].published.events.pop();
  await assert.rejects(apply(52), /review again/);
  const preview = await call({});
  items[0].etag = 'changed';
  await assert.rejects(call({operation:'apply',reviewId:preview.reviewId,only:52,remove:true}), /review again/);
  items[0].etag = 'v1';
  assert.equal((await apply(52, true)).completed, 1);
  assert.deepEqual(writes, ['POST', 'DELETE']);
  assert.equal(items.length, 0);
});

test('legacy school labels with matching dates are preserved without taking ownership', async t => {
  const { call, connect, publication, items, writes } = example(t);
  await connect();
  for (const [title, tag, legacy] of [
    ['T1W1', 'term', 'T1W1'],
    ['Happy Bday Example (PE)', 'SWC', '[SWC] Happy Bday Example (Art)'],
  ]) {
    Object.assign(publication.events[0], {title, tag});
    items[0] = {id:'external', etag:'old', summary:legacy, start:{date:'2025-01-01'}, end:{date:'2025-01-02'}};
    assert.equal((await call({})).rows[0].action, 'Legacy title match');
    items[0].end.date='2025-01-03';
    assert.equal((await call({})).rows[0].action, 'Create');
  }
  assert.deepEqual(writes, []);
});

test('Staff description sync uses explicit published text and supports updates and removal', async t => {
  const { call, connect, writes, items, publication, data } = example(t);
  await connect();
  Object.assign(publication.events[0], {
    description:'Staff only room details', notes:'Private legacy note',
    audience:'Staff and parents', parentText:'Concert', parentDetails:'For families',
  });
  publication.dayNotes = { '2025-01-01':'Private day note' };
  const send = async preview => call({ operation:'apply', reviewId:preview.reviewId, remove:false });
  const parent = await call({ target:'parent' });
  assert.equal(parent.rows[0].event.description,'For families');
  assert.doesNotMatch(JSON.stringify(parent), /Staff only|Private/);
  const create = await call({});
  assert.equal(create.rows[0].event.description,'Staff only room details');
  assert.doesNotMatch(JSON.stringify(create),/For families|Private/);
  await send(create);
  assert.equal(items[0].description,'Staff only room details');
  assert.doesNotMatch(JSON.stringify(items), /For families|Private/);
  const published = data().years[2025].published.events[0];
  assert.equal((await call({})).rows[0].action,'Unchanged');
  published.description = 'Bring materials';
  const update = await call({});
  assert.equal(update.rows[0].action,'Update');
  assert.equal(update.rows[0].before.description,'Staff only room details');
  await send(update);
  assert.equal(items[0].description,'Bring materials');
  data().years[2025].published.events[0].description = '';
  const clear = await call({});
  assert.equal(clear.rows[0].event.description,'');
  await send(clear);
  assert.equal(items[0].description,'');
  assert.deepEqual(writes,['POST','PATCH','PATCH']);
  delete items[0].description;
  assert.equal((await call({})).rows[0].action,'Unchanged');
  delete data().years[2025].published.events[0].description;
  items[0].description = 'Existing manual information';
  const legacy = await call({});
  assert.equal(legacy.rows[0].action,'Unchanged');
  assert.doesNotMatch(JSON.stringify(legacy), /Existing manual information/);
  data().years[2025].published.events[0].title = 'Renamed';
  await send(await call({}));
  assert.equal(items[0].description,'Existing manual information');
});

for (const target of ['school','parent']) {
  test('Protected remote-only ' + target + ' descriptions stay out of review', async t => {
    const { call, connect, items } = example(t);
    await connect();
    const id = crypto.randomUUID();
    items.push({
      id:'gsis2' + target[0] + '2025' + id.replaceAll('-',''),
      etag:'v1', locked:true, summary:'Protected entry', description:'Sensitive external text',
      start:{ date:'2025-01-02' }, end:{ date:'2025-01-03' },
      extendedProperties:{ private:{ gsisKey:id, gsisSource:'gsis-v2-' + target + '-2025' } },
    });
    const result = await call({target});
    assert.ok(result.rows.some(row => row.action === 'Protected'));
    assert.doesNotMatch(JSON.stringify(result), /Sensitive external text/);
  });
}

test('Diagnostics isolate local configuration, live role and reconciliation without authorising writes', async t => {
  const {call,connect,auth,school,writes,grants,data}=example(t);
  const config = () => call({operation:'configuration'});
  assert.equal((await config()).connected,false);
  assert.deepEqual(grants(),[]);
  await assert.rejects(call({operation:'access'}),/Connect/);
  await connect();
  const prior = structuredClone(data());
  for (const target of ['school','parent']) {
    assert.deepEqual(await call({operation:'access',target}),{role:'writer'});
    const report = await call({operation:'reconcile',target});
    assert.deepEqual(report,{counts:target==='school'?{Create:1}:{}});
  }
  assert.equal(school.helperReviews,undefined);
  assert.deepEqual(data(),prior);
  assert.deepEqual(writes,[]);
  school.env.CALENDAR_SCHOOL_ID='elsewhere';
  assert.equal((await config()).configured,false);
  await assert.rejects(call({operation:'access'}),/destination/);
  await assert.rejects(call({operation:'reconcile',revision:0}),/Refresh/);
  auth.user.role='user';
  for (const operation of ['configuration','access','reconcile'])
    await assert.rejects(call({operation}),/editor access/);
});

for (const target of ['school', 'parent']) {
  test('Recreated ' + target + ' event survives review and explicit batch removal', async t => {
    const {call, connect, writes, items, data} = example(t);
    await connect();
    const events = () => data().years[2025].published.events;
    Object.assign(events()[0], {audience:'Staff and parents', parentText:'Family day'});
    const send = reviewId => call({target, operation:'apply', reviewId, remove:true});
    await send((await call({target})).reviewId);
    const original = items[0].id;
    items[0].description = 'Remote copy only';
    events()[0].id = crypto.randomUUID();
    const preview = await call({target});
    assert.deepEqual(preview.rows.map(row => row.action), ['Review managed match']);
    assert.doesNotMatch(JSON.stringify(preview), /Remote copy only/);
    await assert.rejects(send(preview.reviewId), /review again/);
    events().push({...events()[0], id:crypto.randomUUID(), title:'Other', parentText:'Other'});
    const mixed = await call({target});
    assert.equal((await send(mixed.reviewId)).completed, 1);
    assert.deepEqual(writes, ['POST', 'POST']);
    assert.equal(items[0].id, original);
    assert.equal(items[0].description, 'Remote copy only');
  });
}

for (const target of ['school', 'parent']) {
  test('Identical ' + target + ' choices keep the original identity and reject reordered reviews', async t => {
    const { reviewChoices } = await import('../public/suite-calendar-controls.js');
    const { call, connect, publication, items, writes } = example(t);
    await connect();
    const first = publication.events[0];
    Object.assign(first, {
      audience: 'Staff and parents', parentText: 'Parent assembly', title: 'Staff assembly',
      venue: 'Staff room', staffVenueOnly: true, from: '09:00', to: '10:00',
      description: 'Staff notes', parentDetails: 'Family description', notes: 'Private detail',
    });
    const second = { ...first, id: crypto.randomUUID() };
    publication.events.push(second);
    const preview = await call({ target });
    const choices = reviewChoices(preview.rows);
    assert.equal(choices.length, 2);
    assert.deepEqual(choices[1].matches, [1, 2]);
    assert.match(choices[0].label, /^Row 1\b.*10:00/);
    assert.match(choices[1].label, /^Row 2\b.*10:00/);
    assert.doesNotMatch(JSON.stringify(choices), /Staff notes|Family description|Private detail/);
    for (const event of [first, second])
      assert.ok(!JSON.stringify(choices).includes(event.id));
    if (target === 'parent') {
      assert.match(choices[0].label, /Parent assembly/);
      assert.doesNotMatch(JSON.stringify(choices), /Staff/);
    } else assert.match(choices[0].label, /Staff assembly.*Staff room/);

    // The two rows still look identical after reversing. Their identities changed.
    const applyOne = reviewId => call({ operation: 'apply', reviewId, target, remove: false, only: 1 });
    publication.events.reverse();
    await assert.rejects(applyOne(preview.reviewId), { status: 409 });
    assert.deepEqual(writes, []);
    const fresh = await call({ target });
    assert.deepEqual(reviewChoices(fresh.rows), choices);
    assert.equal((await applyOne(fresh.reviewId)).completed, 1);
    assert.deepEqual(writes, ['POST']);
    assert.equal(items[0].extendedProperties.private.gsisKey, first.id);
    assert.deepEqual(publication.events.map(e => e.id), [second.id, first.id]);
  });
}

test('Review labels compare only visible Singapore dates, times, titles and locations without renumbering rows', async () => {
  const { reviewChoices } = await import('../public/suite-calendar-controls.js');
  const event = {
    id: 'protected-id', summary: 'Class visit', location: 'Hall', description: 'Secret',
    start: { dateTime: '2027-02-01T09:00:00+08:00' }, end: { dateTime: '2027-02-01T10:00:00+08:00' },
  };
  const rows = [
    { action: 'Unchanged', event: { ...event, location: 'Library' } },
    { action: 'Protected', event: { ...event, end: { dateTime: '2027-02-01T10:30:00+08:00' } } },
    { action: 'Remove', before: { ...event, start: { dateTime: '2027-02-01T01:00:00Z' } } },
    { action: 'Create', event: { ...event, summary: '  CLASS   visit ' } },
    { action: 'Update', before: event, event: {
      summary: 'Class visit', start: { date: '2027-02-01' }, end: { date: '2027-02-02' },
    } },
  ];
  const saved = structuredClone(rows);
  const choices = reviewChoices(rows);
  assert.deepEqual(choices.map(c => c.matches), [[1], [2], [3, 4], [3, 4], [5]]);
  assert.match(choices[2].label, /^Row 3\b.*Remove.*Class visit.*Hall.*9:00.*10:00/);
  assert.match(choices[4].label, /^Row 5\b.*Update.*2027-02-01.*2027-02-02/);
  assert.doesNotMatch(JSON.stringify(choices), /Secret|protected-id/);
  assert.deepEqual(rows, saved);
});
