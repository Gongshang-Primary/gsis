import { Problem,uuid } from './classes.mjs';
const local=at=>new Date(at+28800000).toISOString();
export const periodSchema = [
  'CREATE TABLE IF NOT EXISTS lord_period_records(period TEXT NOT NULL,source TEXT NOT NULL,id TEXT NOT NULL,record TEXT NOT NULL,PRIMARY KEY(period,source,id))'
];
export function closePeriod(cmd,data,user,app,folder,now=Date.now()){
  if(cmd.action!=='closePeriod')return false;
  if(app!=='overlord'||user.role!=='admin')throw new Problem('Administrator access required.',403);
  const today=local(now).slice(0,10);
  if(local(now).slice(11,16)<'18:00'||cmd.end!==today||cmd.confirmation!=='CLOSE '+today)
    throw new Problem('Close only through today after 18:00 Singapore time. Check the confirmation.');
  if(!uuid(cmd.requestId)||!folder||cmd.folder!==folder||!Array.isArray(cmd.files)||cmd.files.length!==3||
    new Set(cmd.files).size!==3||cmd.files.some(id=>typeof id!=='string'||!/^[a-zA-Z0-9_-]{5,200}$/.test(id)))
    throw new Problem('Verify the three REIGN files in the configured folder first.');
  const previous=data.events.filter(e=>e.action==='closePeriod').at(-1)?.end||'';
  const eligible=data.bookings.filter(b=>b.date>previous && b.date<=today);
  if(!eligible.length||previous>=today||eligible.length!==cmd.count)
    throw new Problem('Refresh the current period and verify every booking.');
  if(data.bookings.some(b=>b.status==='Collected'||b.issue||b.unverifiedClosure||b.unverifiedReturn)||
    eligible.some(b=>b.status==='Booked'||[...b.items,...Object.values(b.accessories||{})].some(i=>i.out!==i.returned)))
    throw new Problem('Resolve open loans, uncollected reservations and issues before closing.');
  data.events.push({id:crypto.randomUUID(),action:'closePeriod',at:new Date(now).toISOString(),
    actor:user.email,previous,end:today,files:cmd.files,count:eligible.length,
    detail:'REIGN through '+today+' · '+eligible.length+' bookings'});
  return true;
}
// Preserve immutable copies in the same D1 transaction. Retaining live history
// keeps existing receipt links valid and makes recovery independent of Drive.
export function periodWrites(db,marker,operation) {
  return [
    db.prepare(`INSERT INTO lord_period_records
      SELECT ?,'booking',id,record FROM equipment_bookings WHERE day>? AND day<=?
      AND (SELECT operation FROM equipment_version WHERE id=1)=?`).bind(marker.id,marker.previous,marker.end,operation),
    db.prepare(`INSERT INTO lord_period_records
      SELECT ?,'event',id,record FROM equipment_events WHERE revision>
      COALESCE((SELECT max(revision) FROM equipment_events WHERE json_extract(record,'$.action')='closePeriod'),-1)
      AND (SELECT operation FROM equipment_version WHERE id=1)=?`).bind(marker.id,operation),
  ];
}
