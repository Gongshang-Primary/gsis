import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { Suite } from '../server/suite.mjs';
import { writeRoster } from '../server/suite-roster-storage.mjs';
import { display, emptyDay } from '../public/suite-roster-policy.js';
import { connectDrive, disconnectDrive, uploadAllocationLog } from '../public/suite-drive.js';
import { dailyAllocationLog } from '../public/roster-daily-log.js';

const date='2099-02-01';
const user={email:'admin@gsps.edu.sg',role:'admin'};
const folder='testFolder',drive='testSharedDrive',group='staff@gsps.edu.sg';
const file='reservedFile';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');

async function setup(t) {
  const db=new DatabaseSync(':memory:');
  const sql={exec(q,...args){
    const rows=db.prepare(q).all(...args);
    rows.toArray=()=>rows.slice();
    return rows;
  }};
  const suite=new Suite(sql,{ADMIN_EMAILS:user.email+',second@gsps.edu.sg',ROSTER_STAFF_GROUP:group});
  db.exec('CREATE TABLE publications(data TEXT);CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  const day=emptyDay(date);
  day.staff=['A','B'].map(id=>({id,name:'Fiction '+id,group:'EO',available:'0-16',quota:'6'}));
  day.lessons=[{id:'lesson',subject:'Math 李',className:'1P',teachers:['A'],periods:'2'}];
  day.absences=[{id:'absence',staff:'A',periods:'2',note:'NEVER EXPORT'}];
  writeRoster(sql,{days:{[date]:day},archive:[],published:{},visibility:{},allocationFolderId:folder});
  const open=()=>{
    const ctx=suite.run('roster','state',user);
    ctx.save=async data=>{
      const reply=suite.run('roster','save',user,{revision:ctx.revision,data,expectedActor:user.email});
      Object.assign(ctx,reply);
    };
    return ctx;
  };
  async function publish(){
    const ctx=open(),data=structuredClone(ctx.data),rows=display(data.days[date]);
    data.published[date]=rows;
    data.visibility[date]=true;
    data.archive.push({date,id:crypto.randomUUID(),rows,at:new Date().toISOString()});
    await ctx.save(data);
    return open();
  }
  const old=globalThis.fetch;
  t.after(()=>{disconnectDrive();globalThis.fetch=old;delete globalThis.google;db.close();});
  globalThis.google={accounts:{oauth2:{initTokenClient:({callback,scope})=>({
    requestAccessToken(){callback({access_token:'fiction',scope});},
  })}}};
  const s={writes:[],open,publish,version:0};
  globalThis.fetch=async (url,opts)=>{
    const {pathname:path,searchParams:q}=new URL(url);
    assert.equal(opts.headers.Authorization,'Bearer fiction');
    if (path==='/drive/v3/about') return Response.json({user:{emailAddress:user.email}});
    if (path.endsWith('/generateIds')) return Response.json({ids:[file]});
    if (path.endsWith('/permissions')) {
      const bad=s.exposed===path.split('/').at(-2);
      return Response.json({permissions:bad ? [{type:'anyone',role:'reader'}] :
        [{type:'group',emailAddress:group,role:'reader'}]});
    }
    if (path.endsWith('/'+folder)) return Response.json({id:folder,driveId:drive,
      capabilities:{canAddChildren:true},mimeType:'application/vnd.google-apps.folder'});
    if (path==='/drive/v3/files') return Response.json({files:s.meta ? [s.meta] : []});
    if (path==='/drive/v3/files/'+file) {
      if (!s.meta) return new Response(null,{status:404});
      return Response.json(s.meta,{headers:s.noTag ? {} : {ETag:'"v'+s.version+'"'}});
    }
    assert.ok(path.startsWith('/upload/drive/v3/files'));
    assert.equal(q.get('supportsAllDrives'),'true');
    assert.ok(open().data.allocationDaily[date].pending.ticket);
    if (opts.method==='POST') {
      assert.equal(s.meta,undefined);
      const body=await opts.body.text();
      const meta=JSON.parse(body.split('\r\n')[3]);
      assert.equal(meta.name,'2099 02Feb 01 - log.txt');
      assert.equal(meta.id,file);
      assert.deepEqual(meta.parents,[folder]);
      s.meta={...meta,driveId:drive,trashed:false};
      s.text=body.split('\r\n\r\n').at(-1).split('\r\n--')[0];
    } else {
      assert.equal(opts.method,'PATCH');
      assert.equal(path,'/upload/drive/v3/files/'+file);
      assert.equal(opts.headers['If-Match'],'"v'+s.version+'"');
      if(s.race) return new Response(null,{status:412});
      const next=await new Response(opts.body).text();
      assert.ok(next.startsWith(s.text+'\n'));
      s.text=next;
    }
    s.writes.push(opts.method);
    assert.doesNotMatch(s.text,/NEVER EXPORT/);
    s.version++;
    Object.assign(s.meta,{version:String(s.version),size:Buffer.byteLength(s.text),sha256Checksum:hash(s.text)});
    if(s.lost) throw TypeError('Lost response');
    return Response.json(s.meta);
  };
  await connectDrive('12345-synthetic.apps.googleusercontent.com',user.email);
  return s;
}

test('Two administrator tabs, later publication and lost replies converge on one dated file',async t=>{
  const s=await setup(t);
  const first=await s.publish(),stale=s.open();
  s.lost=true;
  await assert.rejects(uploadAllocationLog(first,date),/Lost response/);
  await assert.rejects(uploadAllocationLog(stale,date));
  const second=await s.publish();
  await uploadAllocationLog(second,date);
  assert.deepEqual(second.allocationLogs.map(r=>r.file),['',file]);
  await assert.rejects(uploadAllocationLog(second,date),/Lost response/);
  const last=s.open();
  await uploadAllocationLog(last,date);
  assert.deepEqual(last.allocationLogs.map(r=>r.file),[file,file]);
  assert.equal(s.text,dailyAllocationLog(last.allocationLogs,date).text);
  assert.deepEqual(s.writes,['POST','PATCH']);
});

for(const mode of ['no group','folder open','file open','wrong content','no validator','external change'])
  test('Keep the saved file when preflight fails · '+mode,async t=>{
    const s=await setup(t);
    const first=await s.publish();
    await uploadAllocationLog(first,date);
    const second=await s.publish();
    if(mode==='no group') second.rosterStaffGroup='';
    if(mode==='folder open') s.exposed=folder;
    if(mode==='file open') s.exposed=file;
    if(mode==='wrong content') s.meta.sha256Checksum=hash('unrelated');
    if(mode==='no validator') s.noTag=true;
    if(mode==='external change') s.race=true;
    const prior=s.text;
    await assert.rejects(uploadAllocationLog(second,date));
    assert.equal(s.text,prior);
    assert.deepEqual(s.writes,['POST']);
    assert.equal(s.open().allocationLogs[0].file,'');
  });

test('An explicit precondition refusal allows a fresh review of the original file',async t=>{
  const s=await setup(t);
  await uploadAllocationLog(await s.publish(),date);
  s.race=true;
  await assert.rejects(uploadAllocationLog(await s.publish(),date),/changed/i);
  assert.equal(s.open().data.allocationDaily[date].pending,undefined);
  s.race=false;
  await uploadAllocationLog(s.open(),date);
  assert.deepEqual(s.writes,['POST','PATCH']);
});

test('An interrupted replacement without a matching remote result never retries blindly',async t=>{
  const s=await setup(t);
  await uploadAllocationLog(await s.publish(),date);
  const prior=s.text;
  const provider=globalThis.fetch;
  let attempts=0;
  globalThis.fetch=(url,options)=>{
    if (options.method==='PATCH') {
      attempts++;
      throw TypeError('Connection interrupted');
    }
    return provider(url,options);
  };
  await assert.rejects(uploadAllocationLog(await s.publish(),date),/interrupted/);
  await assert.rejects(uploadAllocationLog(s.open(),date),/unresolved/);
  assert.equal(attempts,1);
  assert.equal(s.text,prior);
  assert.equal(s.open().allocationLogs[0].file,'');
});

test('A stale reservation cannot recreate a file after the school hides the date',async t=>{
  const s=await setup(t),tab=await s.publish(),network=globalThis.fetch;
  globalThis.fetch=(url,opts)=>{
    if (opts.method==='POST') throw TypeError('Interrupted before creation');
    return network(url,opts);
  };
  await assert.rejects(uploadAllocationLog(tab,date),/Interrupted/);
  const current=s.open();
  current.data.visibility[date]=false;
  await current.save(current.data);
  globalThis.fetch=network;
  await assert.rejects(uploadAllocationLog(tab,date));
  assert.deepEqual(s.writes,[]);
});

test('Before creation a fresh admin can resume only the same dated file ID',async t=>{
  const s=await setup(t),tab=await s.publish(),network=globalThis.fetch;
  globalThis.fetch=(url,opts)=>{
    if (opts.method==='POST') throw TypeError('Interrupted before creation');
    return network(url,opts);
  };
  await assert.rejects(uploadAllocationLog(tab,date),/Interrupted/);
  assert.equal(s.open().data.allocationDaily[date].file,file);
  globalThis.fetch=network;
  await uploadAllocationLog(s.open(),date);
  assert.deepEqual(s.writes,['POST']);
  assert.equal(s.open().allocationLogs[0].file,file);
});
for (const existing of [false,true]) test('Hide after reservation stops upload before dispatch · append '+existing,async t=>{
  const s=await setup(t);
  if(existing) await uploadAllocationLog(await s.publish(),date);
  const tab=await s.publish(), save=tab.save;
  const visibility=async visible=>{
    const ctx=s.open(), data=structuredClone(ctx.data);
    data.visibility[date]=visible;
    await ctx.save(data);
  };
  tab.save=async cmd=>{
    await save(cmd);
    if(cmd.dailyLogExport?.action==='reserve') await visibility(false);
  };
  await assert.rejects(uploadAllocationLog(tab,date));
  assert.deepEqual(s.writes,existing?['POST']:[]);
  assert.equal(s.open().data.allocationDaily[date].pending.phase,'reserved');
  await visibility(true);
  await uploadAllocationLog(s.open(),date);
  assert.deepEqual(s.writes,existing?['POST','PATCH']:['POST']);
  assert.equal(s.open().data.allocationDaily[date].pending,undefined);
});
