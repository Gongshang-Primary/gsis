import {test,expect} from '@playwright/test';
import {emptyDay,schedule} from '../public/suite-roster-policy.js';

import {build} from 'esbuild';
import {Miniflare,convertV4MiniflareOptions,Response} from 'miniflare';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';

// A separate school keeps these synthetic account links out of the rest
// of the browser suite. Do not dispatch any outbound provider requests.
test('Review peer replacement on phone and desktop and commit only one agreed period',async({page,browser})=>{
  const worker=await build({entryPoints:[fileURLToPath(new URL('../server/index.mjs',import.meta.url))],
    bundle:true,write:false,format:'esm',external:['cloudflare:workers']});
  const school=new Miniflare(convertV4MiniflareOptions({
    script:worker.outputFiles[0].text,modules:true,compatibilityDate:'2026-06-01',
    bindings:{LOCAL_EMAIL:'admin@gsps.edu.sg',ADMIN_EMAILS:'admin@gsps.edu.sg,second@gsps.edu.sg',KP_EMAILS:'kp@gsps.edu.sg'},
    durableObjects:{SCHOOL:{className:'School',useSQLite:true}},d1Databases:['EQUIPMENT'],
    serviceBindings:{ASSETS:async req=>{
      const path=new URL(req.url).pathname;
      if (!/^\/[a-z0-9.-]+$/.test(path)) return new Response('',{status:404});
      const type=path.endsWith('.js')?'text/javascript':path.endsWith('.css')?'text/css':'text/html';
      const file=path==='/roster'?'/roster.html':path;
      const bytes=await readFile(new URL('../public'+file,import.meta.url)).catch(()=>null);
      return new Response(bytes,{status:bytes?200:404,headers:{'Content-Type':type}});
    }},
    outboundService:()=>{throw Error('Unexpected request outside the local school.');},
  }));
  try {
    const baseURL=(await school.ready).origin;
    expect(new URL(baseURL).hostname).toBe('127.0.0.1');
    await check(page,browser,baseURL);
  } finally {
    await page.close();
    await school.dispose();
  }
});

async function check(page,browser,baseURL) {
  const peer=await browser.newContext({baseURL});
  await peer.addCookies([{url:baseURL,name:'gsis_local_role',value:'kp'}]);
  const admin=page.request,api=baseURL+'/v2/roster/api/',date='2099-01-07',headers={origin:baseURL};
  await page.route('**/*',route=>new URL(route.request().url()).origin===baseURL?route.continue():route.abort());
  const state=async(request=admin)=>await (await request.get(api+'state',{headers})).json();
  async function post(request,path,data) {
    const reply=await request.post(path,{headers,data});
    expect(reply.status(),path+' '+(await reply.text()).slice(0,140)).toBe(200);
    return reply.json();
  }
  const email=id=>id+'@gsps.edu.sg';
  const names=['admin','kp','dune','ember'];
  for (const id of names) await post(admin,baseURL+'/contacts/api/add-contact',{expectedActor:email('admin'),name:'Teacher '+id,
    email:email(id),status:'Active',requestId:crypto.randomUUID()});
  const {rows}=await (await admin.get(baseURL+'/contacts/api/data',{headers})).json();
  await post(admin,baseURL+'/contacts/api/save-data',{expectedActor:email('admin'),requestId:crypto.randomUUID(),
    changes:rows.map((r,i)=>({id:r.id,field:'Mobile No',expected:'',value:String(80000001+i)}))});
  const initial=await state();
  const people=initial.adHocContacts;
  const ids=names.map(name=>people.find(p=>p.name==='Teacher '+name).id);
  async function act(request,data) {
    const {user,revision}=await state(request);
    return post(request,api+'save',{expectedActor:user.email,expectedRole:user.role,revision,data});
  }
  const [a,b,c,d]=ids;
  const day={...emptyDay(date),staff:ids.map((id,i)=>({id,name:'Teacher '+names[i],group:'EO',available:'0-12',quota:i===1?'0':'6'})),
    lessons:[{id:'art',periods:'2-3',subject:'Art',className:'4A',venue:'Studio',teachers:[a]},
      {id:'math',periods:'2',subject:'Math',className:'5B',venue:'5B',teachers:[d]}]};
  await act(admin,{published:{},runs:[],...initial.data,days:{...initial.data.days,[date]:day}});
  const reported=await post(admin,api+'report',{requestId:crypto.randomUUID(),expectedActor:email('admin'),expectedRole:'admin',
    revision:(await state()).revision,absenceEntry:{date,alias:email('admin'),periods:[2,3],plan:[],generalNote:'Private'}});
  const row=reported.rows.find(r=>r.email===email('admin'));
  await act(admin,{confirmRelief:{date,id:row.id,staffId:a,periods:[2,3],confirmed:true}});
  const id=(await state()).exchange[date].blocks[0].id;
  await act(admin,{lessonAction:{date,action:'ask',id,recipientId:b}});
  const request=(await state(peer.request)).exchange[date].requests.at(-1);
  await act(peer.request,{lessonAction:{date,action:'accept',id:request.id}});
  await peer.close();
  const errors=[],writes=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(r.url().endsWith(api+'save'))writes.push(r.postDataJSON())});
  await page.setViewportSize({width:360,height:780});
  await page.goto(baseURL+'/v2/roster/?date='+date+'#assignRelief');
  const pick=page.getByRole('button',{name:'Review Teacher dune for P2'});
  const confirm=page.getByRole('button',{name:'Replace Teacher kp with Teacher dune for P2'});
  const bar=page.locator('.roster-cell-status');
  await expect(pick).toBeEnabled();
  await expect(page.getByRole('button',{name:'Combine Teacher ember for P2'})).toHaveCount(0);
  await pick.click();
  await expect(confirm).toBeVisible();
  await expect(bar).toContainText('Teacher kp keeps P3');
  await expect(bar).toContainText('R -2 → -1');
  await expect(bar).toContainText('R 6 → 5');
  expect(await bar.evaluate(node=>node.scrollWidth<=node.clientWidth)).toBe(true);
  await page.keyboard.press('Enter');
  expect(writes).toHaveLength(0);
  await page.keyboard.press('Escape');
  await expect(confirm).toBeHidden();
  await pick.click();
  await expect(confirm).toBeVisible();
  await page.locator('.ops-relief-anchor h3').click();
  await expect(confirm).toBeHidden();
  expect(writes).toHaveLength(0);
  await page.setViewportSize({width:1366,height:900});
  await pick.click();
  await expect(confirm).toBeVisible();
  await expect(bar).toContainText('Draft only');
  await confirm.click();
  await expect(page.locator('.ops-selected-relief')).toContainText('Teacher dune');
  expect(writes).toHaveLength(1);
  const result=await state();
  const next=result.data.days[date];
  const assigned=schedule(next).assignments;
  expect(assigned.find(r=>r.period===2)).toMatchObject({staffId:c,origin:'smc'});
  expect(assigned.find(r=>r.period===3)).toMatchObject({staffId:b,origin:'peer'});
  expect(result.exchange[date].requests.at(-1).retainedPeriods).toEqual([3]);
  expect(errors).toEqual([]);
}
