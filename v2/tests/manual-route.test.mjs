import { pictures } from '../public/manual/pictures.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { manualFetch } from '../server/manual.mjs';

const path='/v2/manual/';
const request=(filename='',method='GET')=>new Request('https://school.test'+path+filename,{method});
const approved=[...new Set(Object.values(pictures).flat().map(p=>p.src.slice(2)))];
const files=[...approved,'guide.js','guide.css','school.js','operations.js','pictures.js','chapters.js','image-set.js','images/screen.webp'];
function privateResponse(response) {
  assert.match(response.headers.get('cache-control'),/private, no-store/);
  assert.match(response.headers.get('x-robots-tag'),/noindex/);
  assert.equal(response.headers.get('cross-origin-resource-policy'),'same-origin');
}

const protectedFiles=['images/screen.webp'];
test('Anonymous readers can load the manual and search chapters with reviewed screenshots only',async()=>{
  assert.equal(approved.length,34);
  const env={GOOGLE_CLIENT_ID:'test',ASSETS:{fetch:req=>new Response(new URL(req.url).pathname)}};
  for (const method of ['GET','HEAD']) {
    for (const file of ['',...files]) {
      const response=await manualFetch(request(file,method),env);
      privateResponse(response);
      assert.equal(response.status,protectedFiles.includes(file)?401:200,file);
      assert.equal(response.headers.has('set-cookie'),false);
      if (method==='HEAD') assert.equal(await response.text(),'');
    }
  }
  assert.equal((await manualFetch(request('', 'POST'),env)).status,405);
  assert.equal((await manualFetch(request('unlisted.js'),env)).status,404);
});

test('Any valid staff session can read only the manual assets, with no browser cache',async()=>{
  const env={
    LOCAL_EMAIL:'teacher@gsps.edu.sg',
    SCHOOL:{getByName:()=>({entryRole:(email,name)=>{
      assert.equal(email,'teacher@gsps.edu.sg');
      assert.equal(name,'home');
      return 'user';
    }})},
    ASSETS:{fetch:async req=>{
      assert.equal(req.headers.get('cookie'),null);
      return new Response(new URL(req.url).pathname,{headers:{'Cache-Control':'public'}});
    }},
  };
  const local=(file,method='GET')=>new Request('http://localhost'+path+file,{method});
  for (const file of ['',...files]) {
    const res=await manualFetch(local(file),env);
    assert.equal(res.status,200);
    privateResponse(res);
    assert.equal(await res.text(),'/manual/'+file);
    assert.match(res.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  }
  const head=await manualFetch(local('guide.js','HEAD'),env);
  assert.equal(head.status,200);
  assert.equal(await head.text(),'');
  for(const file of ['index.html','api','other.js','images/item.svg','images/private.json'])
    assert.equal((await manualFetch(local(file),env)).status,404);
  env.ASSETS.fetch=async()=>Response.redirect('https://school.test/manual/',302);
  assert.equal((await manualFetch(local('guide.js'),env)).status,404);
});

test('A local development address does not enable the remote manual',async()=>{
  assert.equal((await manualFetch(request('images/screen.webp'),{LOCAL_EMAIL:'teacher@gsps.edu.sg'})).status,401);
});

test('A session with a role still needs an exact school email address',async()=>{
  for (const email of ['x@school.test','x@gsps.edu.sg.example','x@kids.gsps.edu.sg','x@y@gsps.edu.sg']) {
    const env={
      LOCAL_EMAIL:email,
      SCHOOL:{getByName:()=>({entryRole:()=> 'admin'})},
      ASSETS:{fetch:()=>assert.fail('No asset may be fetched for an external identity')},
    };
    for (const file of protectedFiles) {
      const response=await manualFetch(new Request('http://localhost'+path+file),env);
      assert.equal(response.status,403);
      privateResponse(response);
    }
  }
});

test('The guide serves each approved document as its intended media type when storage returns a path',async()=>{
  const types={'':'text/html','guide.css':'text/css','guide.js':'text/javascript',
    'chapters.js':'text/javascript','school.js':'text/javascript','operations.js':'text/javascript',
    'pictures.js':'text/javascript','image-set.js':'text/javascript'};
  const env={ASSETS:{fetch:async req=>new Response('example',{headers:{
    'Content-Type':new URL(req.url).pathname.slice(1),
  }})}};
  for (const [file,type] of Object.entries(types)) for (const method of ['GET','HEAD']) {
    const response=await manualFetch(request(file,method),env);
    privateResponse(response);
    assert.equal(response.status,200);
    assert.equal(response.headers.get('Content-Type'),type+'; charset=utf-8',file);
    assert.equal(response.headers.get('X-Content-Type-Options'),'nosniff');
    assert.equal(await response.text(),method==='GET'?'example':'');
  }
  const missing=await manualFetch(request('unknown.js'),env);
  assert.equal(missing.status,404);
  assert.doesNotMatch(missing.headers.get('Content-Type'),/javascript/);
});
