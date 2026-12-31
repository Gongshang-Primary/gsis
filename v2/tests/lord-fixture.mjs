// All objects are in memory. This adapter preserves D1's batch transaction and
// write counts while exposing how many rows crossed the database boundary.
import { DatabaseSync } from 'node:sqlite';
import { initialise, equipmentRequest, adhocRequest, board } from '../server/equipment-db.mjs';
import { setupDispatch } from '../server/wa.mjs';

export async function fixture({history=0, live=0, spare=16}={}) {
  const db=new DatabaseSync(':memory:');
  let rows=0;
  function count(results) { rows+=results.length; return {results}; }
  const prepare=(query,args=[])=>({
    bind:(...bound)=>prepare(query,bound),
    first:async ()=>{const row=db.prepare(query).get(...args); if (row) rows++; return row;},
    all:async ()=>count(db.prepare(query).all(...args)),
    execute() {
      const stmt=db.prepare(query);
      return stmt.columns().length ? count(stmt.all(...args)) : {meta:stmt.run(...args),results:[]};
    },
  });
  const equipment={prepare, async batch(statements) {
    db.exec('BEGIN');
    try {
      const result=statements.map(s=>s.execute());
      db.exec('COMMIT');
      return result;
    } catch(error) {db.exec('ROLLBACK');throw error;}
  }};
  const email='fixture-owner@gsps.edu.sg', admin='fixture-admin@gsps.edu.sg';
  const sql={exec:(query,...args)=>db.prepare(query).all(...args)};
  const user=address=>({email:address,role:address===admin?'admin':address==='fixture-power@gsps.edu.sg'?'power':'user'});
  const role=(app,address)=>user(address).role;
  const members=new Map(['lord','overlord','starlord'].map(name=>[name,{read:()=>[]} ]));
  const school={env:{EQUIPMENT:equipment,LORD_SCRIPT_EMAIL:'fixture-relay@gsps.edu.sg',LORD_SCRIPT_AUDIENCE:'local'},
    v2Workspace:true,sql,suite:{role,members}};
  db.exec('CREATE TABLE publications(data TEXT); CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT);'+
    'CREATE TABLE module_members(module TEXT,email TEXT,role TEXT); CREATE TABLE suite_documents(module TEXT,revision INTEGER,data TEXT)');
  setupDispatch(sql);
  school.equipmentReady=initialise(equipment,sql);
  await school.equipmentReady;
  const date=new Date(Date.now()+28800000).toISOString().slice(0,10);
  const past=new Date(Date.now()+28800000-86400000).toISOString().slice(0,10);
  const carts=Array.from({length:live+spare},(_,i)=>({id:crypto.randomUUID(),name:'Tray '+i,
    cart:'Cart '+i,capacity:30,enabled:true,buffer:0}));
  const data=(index=live)=>({item:carts[index].id,date,from:'08:00',to:'09:00',requested:5,className:'Activity',subject:'Science'});
  const command=(index=live)=>({...data(index),action:'book',requestId:crypto.randomUUID()});
  const put=b=>sql.exec('INSERT OR REPLACE INTO equipment_bookings VALUES(?,?,?,?)',b.id,b.date,b.status,JSON.stringify(b));
  const existing=[];
  db.exec('BEGIN');
  for(const cart of carts) sql.exec('INSERT INTO equipment_inventory VALUES(?,?)',cart.id,JSON.stringify(cart));
  for(let i=0;i<history+live;i++) {
    const old=i<history, index=old ? i%carts.length : i-history, cart=carts[index];
    const owner=old && i%100===0?email:'fixture'+(i%100)+'@gsps.edu.sg';
    const b={...data(index),owner,id:crypto.randomUUID(),name:cart.cart,date:old?past:date,status:old?'Returned':'Booked',
      notes:'Private fixture note',createdAt:new Date().toISOString(),createdBy:owner,
      items:[{id:cart.id,name:cart.name,capacity:30,out:old?5:0,returned:old?5:0}],
      notice:{email:'Queued',preview:'Receipt '.repeat(55)},...(old?{custody:[{comments:'Checked '.repeat(30)}]}:{})};
    put(b);
    if (!old) existing.push(b);
    const event={id:crypto.randomUUID(),bookingIds:[b.id],action:'book',at:b.createdAt,actor:owner,detail:cart.name};
    sql.exec('INSERT INTO equipment_events VALUES(?,?,?,?)',event.id,'lord',0,JSON.stringify(event));
    sql.exec("INSERT INTO lord_outbox(id,booking,type,status) VALUES(?,?,'mail','done')",crypto.randomUUID(),b.id);
  }
  db.exec('COMMIT');
  const state=(person=email,app='lord')=>equipmentRequest(school,app,'state',user(person));
  const save=(revision,data,person=email,app='lord')=>equipmentRequest(school,app,'save',user(person),{
    revision,expectedActor:person,data});
  return {db,sql,school,put,existing,date,admin,email,carts,command,save,state,board:()=>board(equipment),
    guest:body=>adhocRequest(school,body),rowCount:()=>rows};
}
