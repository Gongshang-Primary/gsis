// Create the same first submission evidence as the Report Absence page.
// Call before making the simulated change, never on replay.
import {arrangementPreview} from '../server/roster-arrangements.mjs';
export function reviewItems(sql, actor, items, batch) {
  const views=new Map();
  for (const item of items) {
    const {email,date,period,staffId}=item;
    const key=date+'|'+email;
    if (!views.has(key)) {
      const periods=items.filter(i=>i.email===email && i.date===date).map(i=>i.period);
      views.set(key,arrangementPreview(sql,actor,{date,email,periods,batch}));
    }
    const view=views.get(key);
    item.review=view.lessons.find(l=>l.period===period)?.review;
    if (staffId) item.colleagueReview=view.colleagues.find(c=>c.id===staffId)?.review;
  }
  return items;
}
