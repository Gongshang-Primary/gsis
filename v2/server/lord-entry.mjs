import { Problem } from './classes.mjs';
import { adhocRequest } from './equipment-db.mjs';

export const assetPaths = new Map([
  ['/v2/lord/adhoc','/lord-adhoc'],
  ...['lord-adhoc.js','lord-schedule.js','lord-custody-ui.js','lord-adhoc.css','suite-lord-proof.js','ui.js'].map(file=>['/v2/lord/'+file,'/'+file]),
]);

export async function reliefAsset(env,request,path) {
  const asset = await env.ASSETS.fetch(new Request(new URL(path,request.url),{method:request.method}));
  const response = new Response(asset.body,asset);
  response.headers.set('Cache-Control','private, no-store');
  response.headers.set('Referrer-Policy','no-referrer');
  response.headers.set('X-Content-Type-Options','nosniff');
  response.headers.set('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; img-src 'self' data: blob:; form-action 'self'");
  return response;
}

const reply = (status,error) => Response.json({error},{status,headers:{'Cache-Control':'no-store'}});
const limit = 9200000;
export function rejectInvalid(request) {
  if(request.method!=='POST')return reply(405,'Use the collection form.');
  if(request.headers.get('Origin')!==new URL(request.url).origin ||
    request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()!=='application/json')
    return reply(403,'Open the private link from LORD.');
  if(Number(request.headers.get('Content-Length'))>limit)return reply(413,'Photos are too large.');
}

// Short-lived counters within the school object. Neither names nor phone numbers are keys.
export async function reliefApi(school,request) {
  const invalid=rejectInvalid(request);
  if(invalid)return invalid;
  const minute=Math.floor(Date.now()/60000);
  if(school.reliefWindow?.minute!==minute)school.reliefWindow={minute,attempts:new Map()};
  const attempts=school.reliefWindow.attempts;
  function over(key,max) {
    const count=(attempts.get(key)||0)+1;
    attempts.set(key,count);
    return count>max;
  }
  if(over('all',300)||over('ip:'+request.headers.get('CF-Connecting-IP'),90))
    return reply(429,'Please wait a minute and try again.');
  let body;
  try {
    const reader=request.body.getReader();
    let size=0;
    const chunks=[];
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>limit){await reader.cancel();return reply(413,'Photos are too large.');}
      chunks.push(value);
    }
    body=JSON.parse(await new Blob(chunks).text());
  } catch {return reply(400,'Check the collection form.');}
  if(typeof body?.ref==='string' && body.ref.length===36 && over('ref:'+body.ref.toLowerCase(),18))
    return reply(429,'Please wait a minute and try again.');
  try{
    const result=await adhocRequest(school,body);
    return Response.json(result,{headers:{'Cache-Control':'private, no-store'}});
  }catch(e){
    return e instanceof Problem ? reply(e.status,e.message) : reply(503,'Check booking status before trying again.');
  }
}
