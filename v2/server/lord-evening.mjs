import { operations } from './lord-operations.mjs';
import { commit, initialise } from './equipment-db.mjs';

const localDay = now => new Date(now+28800000).toISOString().slice(0,10);
const enabled = env => env.EQUIPMENT && String(env.LORD_EVENING_CLOSE)==='true' &&
  ['LORD_UAT_ONLY','LORD_UAT_EMAIL','LORD_UAT_MARKER'].every(key=>env[key]==null);
export function eveningAlarm({env},now=Date.now()) {
  if (!enabled(env)) return Infinity;
  const start=Date.parse(localDay(now)+'T18:00:00+08:00');
  return now<start ? start : Math.min(start+21600000,Math.floor(now/300000)*300000+300000);
}

// A daily checkpoint is written only after all eligible rows commit. Each
// guarded update checks current revision. Late same-day loans stay open.
export async function eveningSweep(school,now=Date.now()) {
  if (!enabled(school.env)) return;
  const day=localDay(now), cutoff=day+'T10:00:00.000Z';
  if (now<Date.parse(cutoff)) return;
  const {sql,env}=school,db=env.EQUIPMENT;
  sql.exec('CREATE TABLE IF NOT EXISTS lord_evening(day TEXT PRIMARY KEY,closed INTEGER NOT NULL)');
  if ([...sql.exec('SELECT day FROM lord_evening WHERE day=?',day)].length) return;
  await initialise(db,sql);
  const [version,rows]=await db.batch([
    db.prepare('SELECT revision FROM equipment_version WHERE id=1'),
    db.prepare(`SELECT record FROM equipment_bookings WHERE status='Collected' AND day<=?
       AND json_extract(record,'$.collectedAt')<=? AND json_extract(record,'$.notifyV2.uat') IS NULL
       AND (day<? OR json_extract(record,'$.to')<='18:00') ORDER BY id LIMIT 13`).bind(day,cutoff,day)
  ]);
  let revision=version.results[0].revision;
  for (const row of rows.results.slice(0,12)) {
    const booking=JSON.parse(row.record);
    const data={bookings:[booking],events:[]};
    const cmd={action:'forceClose',id:booking.id,reason:'18:00 Singapore time. Physical return unverified. Check all items.'};
    operations(cmd,data,{role:'admin',email:'system'},'overlord',true);
    booking.sweepDay=day;
    await commit(db,'overlord',revision++,cmd,data);
  }
  if (rows.results.length>12) return;
  const count=await db.prepare("SELECT count(*) AS n FROM equipment_bookings WHERE json_extract(record,'$.sweepDay')=?").bind(day).first();
  sql.exec('INSERT OR IGNORE INTO lord_evening VALUES(?,?)',day,count.n);
  return count.n;
}
