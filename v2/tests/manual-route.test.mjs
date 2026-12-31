import { test } from 'node:test';
import assert from 'node:assert/strict';
import { manualFetch } from '../server/manual.mjs';

const path='/v2/manual/';
const request=(filename='',method='GET')=>new Request('https://school.test'+path+filename,{method});
const files=['guide.js','guide.css','school.js','operations.js','pictures.js','chapters.js','image-set.js','images/screen.webp'];
function privateResponse(response) {
  assert.match(response.headers.get('cache-control'),/private, no-store/);
  assert.match(response.headers.get('x-robots-tag'),/noindex/);
  assert.equal(response.headers.get('cross-origin-resource-policy'),'same-origin');
}

test('Direct manual entry uses the school sign in and preserves the chapter',async()=>{
  const env={GOOGLE_CLIENT_ID:'test'};
  const response=await manualFetch(request(),env);
  const html=await response.text();
  privateResponse(response);
  assert.match(html,/Sign in to User manual/);
  assert.match(html,/fetch\('\/v2\/api\/login'/);
  assert.match(html,/location.replace\('\/v2\/manual\/'\+location.hash\)/);
  assert.ok(response.headers.get('set-cookie'));
  assert.match(response.headers.get('content-security-policy'),/script-src 'nonce-/);
  for(const file of files) {
    const res=await manualFetch(request(file),env);
    assert.equal(res.status,401,file);
    privateResponse(res);
  }
  assert.equal((await manualFetch(request('', 'POST'),env)).status,405);
  assert.equal((await manualFetch(request(),{})).status,401);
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
  assert.equal((await manualFetch(request('guide.js'),{LOCAL_EMAIL:'teacher@gsps.edu.sg'})).status,401);
});

test('A session with a role still needs an exact school email address',async()=>{
  for (const email of ['x@school.test','x@gsps.edu.sg.example','x@kids.gsps.edu.sg','x@y@gsps.edu.sg']) {
    const env={
      LOCAL_EMAIL:email,
      SCHOOL:{getByName:()=>({entryRole:()=> 'admin'})},
      ASSETS:{fetch:()=>assert.fail('No asset may be fetched for an external identity')},
    };
    for (const file of ['',...files]) {
      const response=await manualFetch(new Request('http://localhost'+path+file),env);
      assert.equal(response.status,403);
      privateResponse(response);
    }
  }
});
