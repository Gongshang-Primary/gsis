// Local synthetic exercise. The in-memory Worker has no existing school data.
import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { readFile } from 'node:fs/promises';
import { chromium, expect } from '@playwright/test';
import { unstable_dev } from 'wrangler';
import ExcelJS from 'exceljs';
import { classRows } from '../public/ip-policy.js';

const admin='admin@gsps.edu.sg', reader='reviewer@gsps.edu.sg';
const worker=await unstable_dev('server/index.mjs',{
  local:true,ip:'127.0.0.1',port:8891,persist:false,config:'wrangler.jsonc',
  vars:{LOCAL_EMAIL:admin,ADMIN_EMAILS:admin+',second@gsps.edu.sg',KP_EMAILS:reader},
  experimental:{watch:false,disableExperimentalWarning:true,disableDevRegistry:true},
});
const origin='http://127.0.0.1:'+worker.port;
let browser;
async function call(module,action,body,person=admin,status=200) {
  const response=await fetch(origin+'/'+module+'/api/'+action,{
    method:body?'POST':'GET',redirect:'error',
    headers:{Origin:origin,'Content-Type':'application/json',Cookie:person===reader?'gsis_local_role=kp':''},
    body:body && JSON.stringify({...body,expectedActor:person}),
  });
  const data=await response.json();
  assert.equal(response.status,status,module+' '+action+' '+response.status+' '+(data.error||''));
  return data;
}
const deploy=(...args)=>call('deploy',...args);
const contacts=(...args)=>call('contacts',...args);
const revision = p=>({id:p.id,revision:p.revision});
const edits=(changes)=>({requestId:id(),changes});
const change=(person,field,value,expected='')=>({id:person.id,field,value,expected});
async function fixture() {
  const create=await deploy('create',{name:'Synthetic T1'});
  let p=create.plans.at(-1);
  const save=async (op,data={})=>{
    const result=await deploy(op,{...revision(p),...data});
    p=result.plans.find(plan=>plan.id===p.id);
    return result;
  };
  await save('classes',{base:[],classes:Array.from({length:6},(_,i)=>({
    id:id(),name:'Form '+(i+1),short:'F'+(i+1),levels:Array(6).fill(''),
  }))});
  await save('teachers',{edits:Array.from({length:150},(_,i)=>({id:id(),added:true,values:{
    basicName:'Teacher '+String(i+1).padStart(3,'0'),
    status:i<130?'Deploy':i<142?'Active':'Inactive',notes:'Private draft note',
  }}))});
  const ft=p.subjects.find(s=>s.short==='FT').id;
  await save('loads',{edits:p.loads.map(row=>({id:row.id,values:{[ft]:5}}))});
  const rows=classRows(p);
  for(const [i,row] of rows.entries()) row.teachers[ft]=[p.teachers[i].id];
  await save('ip',{rows});
  await save('publish');
  const publicPlan=p;
  const sibling=(await save('duplicate',{name:'Synthetic T2'})).plans.at(-1);
  await deploy('users',{operation:'change',emails:reader,role:'user',revision:create.access.revision});
  const changeAccess=async enabled=>{
    const state=await deploy('state');
    return deploy('pal-access',{...revision(state.plans.find(q=>q.id===p.id)),
      email:reader,enabled,accessRevision:state.palAccess[p.id].revision,membersRevision:state.access.revision});
  };
  await changeAccess(true);
  const view=await deploy('state',undefined,reader);
  assert.deepEqual(view.palPlans.map(q=>q.id),[p.id]);
  assert.equal(view.plans.length,1);
  assert.equal(view.published.id,p.id);
  assert.doesNotMatch(JSON.stringify(view),/Private draft note|Synthetic T2|staffId|palAccess|audit/);
  await deploy('pal',{...revision(sibling),enabled:true},reader,403);
  await deploy('publish',revision(p),reader,403);
  await deploy('ip',{...revision(p),rows},reader,403);
  await deploy('pal-cells',{...revision(p),changes:[{
    rowId:rows[0].id,subjectId:ft,teachers:[],
  }]},reader,403);
  const directory=await contacts('bootstrap');
  assert.equal(directory.people.length,142);
  assert.equal(directory.inactivePeople.length,8);
  const [lead,other]=directory.people, inactive=directory.inactivePeople[0];
  await contacts('save-data',edits([
    change(lead,'GSPS email',reader),change(lead,'Statutory Name','Sample, Lead'),
    change(inactive,'Statutory Name','Private inactive profile'),change(inactive,'Mobile No','80000009'),
  ]));
  const power=await contacts('data',undefined,reader);
  assert.equal(power.editable,false);
  assert.equal(power.rows.length,142);
  await contacts('users',{operation:'change',emails:reader,role:'user',revision:directory.access.revision});
  await contacts('data',undefined,reader,403);
  const ordinary=await contacts('bootstrap',undefined,reader);
  assert.equal(ordinary.user.role,'user');
  assert.doesNotMatch(JSON.stringify(ordinary),/Private draft note|Private inactive profile|80000009|staffId/);
  assert.equal(ordinary.inactivePeople.length,8);
  await contacts('save-data',edits([change(other,'EXT','101')]),reader,403);
  const first=edits([change(other,'EXT','101')]), second=edits([change(other,'EXT','102')]);
  const writes=await Promise.all([first,second].map(async body=>{
    const response=await fetch(origin+'/contacts/api/save-data',{
      method:'POST',redirect:'error',headers:{Origin:origin,'Content-Type':'application/json'},
      body:JSON.stringify({...body,expectedActor:admin}),
    });
    return response.status;
  }));
  assert.deepEqual([...writes].sort(),[200,409]);
  const winner=writes.indexOf(200);
  await contacts('save-data',[first,second][winner]);
  const reread=await contacts('bootstrap');
  assert.equal(reread.people.find(p=>p.id===other.id).ext,String(101+winner));
  console.log('Fixture passed with 150 teachers, 36 forms, two plans, scoped PAL and concurrent Contacts edits.');
  return {publicPlan,sibling,lead,other,changeAccess};
}

async function measure() {
  for(const [module,action] of [['deploy','state'],['contacts','bootstrap']]) {
    for(const [role,person] of [['reader',reader],['admin',admin]]) {
      const times=[];
      let bytes;
      for(let batch=0;batch<4;batch++) {
        await Promise.all(Array.from({length:6},async()=>{
          const start=performance.now();
          const data=await call(module,action,undefined,person);
          times.push(performance.now()-start);
          assert.equal(data.user.email,person);
          bytes=Buffer.byteLength(JSON.stringify(data));
        }));
      }
      times.sort((a,b)=>a-b);
      const percentile=q=>Math.round(times[Math.ceil(times.length*q)-1]);
      console.log(JSON.stringify({module,role,requests:times.length,parallel:6,bytes,
        p50Ms:percentile(.50),p95Ms:percentile(.95),maxMs:percentile(1)}));
    }
  }
}

async function exercise({publicPlan,sibling,lead,other,changeAccess}) {
  browser=await chromium.launch({executablePath:process.env.CHROMIUM || '/usr/bin/chromium'});
  const errors=[];
  async function tab(person,width=1320) {
    const ctx=await browser.newContext({baseURL:origin,viewport:{width,height:860},serviceWorkers:'block'});
    await ctx.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    await ctx.routeWebSocket(url=>url.origin!==origin.replace('http:','ws:'),socket=>socket.close());
    if(person===reader) await ctx.addCookies([{name:'gsis_local_role',value:'kp',url:origin}]);
    const page=await ctx.newPage();
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(20000);
    return page;
  }
  const button=(root,name)=>root.getByRole('button',{name,exact:true});
  const workbook=async (page,choice)=>{
    await button(page,'Export Excel').click();
    const pending=page.waitForEvent('download');
    await button(page,choice).click();
    const book=new ExcelJS.Workbook();
    await book.xlsx.load(await readFile(await (await pending).path()));
    return book.worksheets[0];
  };
  const manager=await tab(admin);
  await manager.addInitScript(([key,value])=>sessionStorage.setItem(key,value),['gsis.plan.'+admin,sibling.id]);
  const warmStart=performance.now();
  await manager.goto('/deploy/');
  await expect(manager.locator('#plan')).toHaveText(publicPlan.name,{timeout:15000});
  console.log('Published plan opened in '+Math.round(performance.now()-warmStart)+' ms');
  await button(manager,'Menu').click();
  await manager.locator('nav summary').filter({hasText:/^Info$/}).click();
  const started=performance.now();
  await button(manager,'Teacher Ttb Load').click();
  const loadRows=manager.locator('.teacher-load tbody tr');
  await expect(loadRows).toHaveCount(130,{timeout:15000});
  console.log('130 teacher loads displayed in '+Math.round(performance.now()-started)+' ms');
  await button(manager,'Filter Load status').click();
  await button(manager,'Sort A to Z').click();
  const loads=await workbook(manager,'Export All');
  assert.deepEqual(loads.getRow(1).values.slice(1,4),['TTb Name','Load status','TTb Occupancy']);
  assert.equal(loads.rowCount,131);
  const totals=loads.getColumn(3).values.slice(2);
  assert.equal(totals.filter(n=>n===5).length,36);
  assert.equal(totals.filter(n=>n===0).length,94);
  await manager.close();

  const user=await tab(reader,390);
  await user.goto('/deploy/');
  await button(user,'Edit PAL').click();
  const dialog=user.getByRole('dialog',{name:'Edit PAL'});
  const toggle=dialog.getByRole('switch');
  await expect(toggle).toBeVisible({timeout:15000});
  assert.equal(await dialog.getByLabel('PAL draft plan').locator('option').count(),1);
  const save=async (op,action,expected=200)=>{
    const pending=user.waitForResponse(r=>r.url()===origin+'/deploy/api/'+op);
    await action();
    const response=await pending;
    const result=await response.json();
    assert.equal(response.status(),expected,result.error);
    return result;
  };
  await save('pal',()=>toggle.check());
  await expect(dialog.getByText(lead.name+' (FT)',{exact:true})).toBeVisible();
  const blank=await save('pal-cells',()=>button(dialog,'Override FTs').click());
  assert.deepEqual(blank.palPlans[0].cells[0].automatic,[]);
  await dialog.getByLabel('Select a teacher').click();
  const picker=dialog.locator('[data-staff-search]');
  await picker.getByRole('combobox').fill(other.name.slice(-5));
  await picker.getByRole('option',{name:other.name,exact:true}).click();
  await expect(dialog.getByLabel('Select a teacher')).toHaveValue(other.id);
  const manual=await save('pal-cells',()=>button(dialog,'Add teacher').click());
  assert.deepEqual(manual.palPlans[0].cells[0].manual,[other.id]);
  await expect(button(dialog,'Remove '+other.name)).toBeVisible();
  const automatic=await save('pal-cells',()=>button(dialog,'Reset to auto').click());
  assert.deepEqual(automatic.palPlans[0].cells[0].automatic,[lead.id]);
  assert.deepEqual(automatic.palPlans[0].cells[0].manual,[other.id]);
  assert.ok(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth));
  const revoked=await changeAccess(false);
  assert.equal(revoked.published.revision,publicPlan.revision);
  assert.equal(revoked.published.palFormTeachers,false);
  await save('pal',()=>toggle.click(),403);
  await expect(toggle).toHaveCount(0);
  await expect(dialog.locator('select')).toHaveCount(0);
  await button(dialog,'Refresh PAL').click();
  await expect(dialog).toContainText('no PAL editing access');
  await user.reload();
  await expect(user.locator('#plan')).toHaveText(publicPlan.name);
  await expect(button(user,'Edit PAL')).toHaveCount(0);
  await user.close();

  const directory=await tab(reader);
  const contactsStart=performance.now();
  await directory.goto('/contacts/');
  const shown=directory.locator('.directory tbody tr:visible');
  await expect(shown).toHaveCount(142,{timeout:20000});
  console.log('142 active contacts displayed in '+Math.round(performance.now()-contactsStart)+' ms');
  const filters=directory.getByRole('dialog',{name:'Filters'});
  const choose=async field=>{
    await button(directory,'+ Add filter').click();
    await button(filters,field).click();
  };
  await choose('Statutory Name');
  await expect(filters.locator('.directory-values label')).toHaveText(['Sample, Lead']);
  await button(filters,'Close').click();
  await choose('Levels');
  await filters.getByLabel('P1',{exact:true}).check();
  await button(filters,'Show 6 contacts').click();
  await expect(shown).toHaveCount(6);
  await button(directory,'Clear filters').click();
  await directory.getByLabel('Show inactive staff').check();
  await expect(shown).toHaveCount(150);
  await directory.getByRole('searchbox',{name:'Search contacts'}).fill(lead.name);
  await expect(shown).toHaveCount(1);
  const contactsExcel=await workbook(directory,'Export Visible');
  assert.equal(contactsExcel.rowCount,2);
  assert.equal(contactsExcel.getCell('A2').value,lead.name);
  assert.ok(!contactsExcel.getRow(1).values.includes('Statutory Name'));
  await directory.close();
  assert.deepEqual(errors,[]);
  console.log('Local browser verified PAL scope, revocation, planning controls, filters and Excel.');
}
try {
  const input=await fixture();
  await exercise(input);
  await measure();
} finally {
  await browser?.close();
  await worker.stop();
}
