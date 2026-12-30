// Run from a trusted Node 24 environment. Default: no writes.
// JSON stdin is the output of an independent migration inventory, plus release evidence.
// Check the three original production IDs before any upload, never overwrite drift.
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {reconcile} from './lord-reconcile.mjs';

const apps=['lord','overlord','starlord'];
const source=readFileSync(new URL('./lord-gateway.mjs',import.meta.url),'utf8');
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
export function build(app,mode){
  check(apps.includes(app)&&['freeze','live'].includes(mode),'invalid target');
  const result=source.replace('const app = hosts.get(url.hostname);',"const app = '"+app+"';")
    .replaceAll('env.MODE',JSON.stringify(mode));
  check(!result.includes('hosts.get(')&&result.includes(JSON.stringify(mode)+' ==='),'gateway mismatch');
  return result;
}
export async function release(input,mode,api,log=console.log){
  check(['check','freeze','live'].includes(mode),'invalid stage');
  const {evidence,previous}=input;
  const parity=reconcile(input);
  if(mode==='check')return parity;
  const required=['backupVerified','ownerReceiptVerified','relayVerified','accessVerified','previewVerified','legacyJobsPaused','directWritesBlocked','v2ChangesHeld','telegramResolved'];
  if(mode==='live')required.push('historyPreserved','frozenReadback','legacyApiBlocked');
  for(const key of required)check(evidence?.[key]===true,'blocked: '+key);
  check(Number.isFinite(evidence.checkedAt)&&evidence.checkedAt<=Date.now()&&Date.now()-evidence.checkedAt<300000,'stale evidence');
  const failures=parity.failures.filter(x=>mode==='live'||x!=='administrator access');
  check(!failures.length,failures.join(', '));
  const project=app=>'/pages/projects/gsps-'+app;
  async function guard(app){
    const p=await api(project(app));
    check(previous?.[app]&&previous[app]===p.canonical_deployment.id&&p.production_branch==='main','production drift: '+app);
    if(mode==='live')check(p.canonical_deployment.deployment_trigger?.metadata?.commit_message==='LORD V2 freeze','missing freeze: '+app);
  }
  for(const app of apps)await guard(app);
  for(const app of apps){
    await guard(app);
    const f=new FormData();
    f.append('manifest','{}');f.append('branch','main');f.append('commit_message','LORD V2 '+mode);
    f.append('_worker.js',new Blob([build(app,mode)],{type:'application/javascript+module'}),'_worker.js');
    const path=project(app), created=await api(path+'/deployments',f);
    log({app,mode,before:previous[app],deployment:created.id});
    check(created.id&&created.environment==='production','unexpected deployment');
    for(let i=0;i<40;i++){
      const d=await api(path+'/deployments/'+created.id);
      check(!['failure','canceled','cancelled'].includes(d.latest_stage.status),'deployment failed: '+app);
      if(d.latest_stage.name==='deploy'&&d.latest_stage.status==='success')break;
      check(i<39,'unconfirmed: '+app);
      await new Promise(resolve=>setTimeout(resolve,3000));
    }
    check((await api(path)).canonical_deployment.id===created.id,'verify production: '+app);
  }
  return {ok:true,mode};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const {CLOUDFLARE_ACCOUNT_ID:id,CLOUDFLARE_API_TOKEN:token}=process.env;
  const api=async(path,body)=>{
    check(/^[a-f0-9]{32}$/.test(id)&&token,'Cloudflare credentials required');
    const res=await fetch('https://api.cloudflare.com/client/v4/accounts/'+id+path,{
      method:body?'POST':'GET',headers:{Authorization:'Bearer '+token},redirect:'error',body,signal:AbortSignal.timeout(30000)});
    const obj=await res.json();check(res.ok&&obj.success,'check deployment status before retry');return obj.result;
  };
  try{
    const result=await release(JSON.parse(readFileSync(0,'utf8')),process.argv[2]||'check',api);
    console.log(result);if(!result.ok)process.exitCode=1;
  }catch(e){console.error(e instanceof SyntaxError?'invalid input':e.message);process.exitCode=1}
}
