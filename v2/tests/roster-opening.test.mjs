import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { openingReview,openingCsv,readOpeningPaste } from '../public/roster-tools.js';
import { pickOpeningCsv,hasDrive,disconnectDrive } from '../public/suite-drive.js';

const date='2027-01-04';
const rows=[{id:'first',name:'Example A',given:0,entitlement:8},
  {id:'second',name:'Teacher, "B"',given:'3',entitlement:'9'},
  {id:'third',name:'Extra',group:'Daily ad hoc'}];

test('CSV round trip preserves quoted labels and zero, and cannot invent earlier balances',()=>{
  const text=openingCsv(rows,date);
  assert.match(text,/2027-01-03/);
  assert.deepEqual(readOpeningPaste(text,date),[['Example A','','0','8'],['Teacher, "B"','','3','9']]);
  for (const invalid of [{name:' =SUM(1)'},{name:'@admin'},{given:''},{entitlement:1.5},{given:'10000'}])
    assert.throws(()=>openingCsv([{...rows[0],...invalid}],date));
  assert.throws(()=>openingCsv(rows,'2027-01-01'),/accounting year/);
  assert.throws(()=>openingCsv([rows[0],{...rows[1],name:'Example A'}],date),/share a name/);
});

test('review excludes both copies of duplicate names, missing names, ad hoc staff and ambiguous directory entries',()=>{
  const {accepted,excluded}=openingReview([...rows,{name:'Same',id:'x'},{name:'Same',id:'y'}],
    readOpeningPaste('"Teacher, ""B""",3,4\nExample A,0,0\nexample   a,8,3\nExtra,3,4\nSame,4,1\n,1,2',date));
  assert.deepEqual(accepted.map(r=>r.person.id),['second']);
  assert.deepEqual(excluded.map(r=>r.reason),['Duplicate in file','Duplicate in file','No matching teacher','Several staff share this name','Missing name']);
});

test('Picker reads only one selected export and never authorises uploads or saves',async t=>{
  const original=globalThis.fetch;
  t.after(()=>{globalThis.fetch=original; delete globalThis.google;disconnectDrive();});
  const ctx={googleClientId:'12345-client',googlePickerApiKey:'key',user:{email:'admin@gsps.edu.sg',role:'admin'}};
  const csv=openingCsv(rows,date);
  const paths=[];
  let mismatch=false;
  globalThis.google={accounts:{oauth2:{initTokenClient:({scope,callback})=>({
    requestAccessToken() { assert.equal(scope,'https://www.googleapis.com/auth/drive.file'); callback({scope,access_token:'local'}); }
  })}},picker:{ViewId:{DOCS:'docs'},Action:{PICKED:1,CANCEL:2},DocsView:class {
    setEnableDrives(){return this;} setIncludeFolders(){return this;}
    setSelectFolderEnabled(v){assert.equal(v,false);return this;}
    setMimeTypes(v){assert.equal(v,'text/csv');return this;}
  },PickerBuilder:class {
    setDeveloperKey(){return this;} setAppId(){return this;}
    setOAuthToken(v){assert.equal(v,'local');return this;} addView(){return this;}
    setCallback(cb){this.cb=cb;return this;} build(){return this;}
    setVisible(){this.cb({action:1,docs:[{id:'chosen'}]});}
  }}};
  globalThis.fetch=async (url,options)=>{
    assert.equal(options.method,undefined);
    assert.equal(options.redirect,'error');
    const {pathname,searchParams}=new URL(url);
    paths.push(pathname);
    if (pathname==='/drive/v3/about') return Response.json({user:{emailAddress:ctx.user.email}});
    assert.equal(pathname,'/drive/v3/files/chosen');
    if (searchParams.has('alt')) return new Response(csv);
    return Response.json({id:'chosen',size:Buffer.byteLength(csv),mimeType:'text/csv',
      sha256Checksum:mismatch?'wrong':createHash('sha256').update(csv).digest('hex')});
  };
  assert.deepEqual(readOpeningPaste(await pickOpeningCsv(ctx),date),readOpeningPaste(csv,date));
  assert.equal(hasDrive(ctx.user.email),false);
  mismatch=true;
  await assert.rejects(pickOpeningCsv(ctx),/changed/);
  ctx.user.role='power';
  await assert.rejects(pickOpeningCsv(ctx),/administrator/);
  assert.equal(paths.length,6);
  assert.equal(hasDrive(ctx.user.email),false);
});
