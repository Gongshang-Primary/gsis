import { Problem } from './classes.mjs';
const fail = message => { throw new Problem(message); };
export function declaration(cmd,data,user,app,now=Date.now()) {
  if (cmd.action !== 'declare') return false;
  const b = data.bookings.find(row=>row.id===cmd.id);
  if (app!=='lord'||!user.email||!b||b.owner!==user.email) throw new Problem('Only the borrower can make a declaration.',403);
  const {outcome,confirmed}=cmd;
  const reason = typeof cmd.reason === 'string' ? cmd.reason.trim() : '';
  if (confirmed!==true || reason.length<10 || reason.length>500) fail('Confirm your declaration and give a reason of 10 to 500 characters.');
  const start=Date.parse(b.date+'T'+b.from+':00+08:00');
  const end=Date.parse(b.date+'T'+b.to+':00+08:00');
  const open=b.status==='Collected';
  if (!(now >= (open?end:start)+1800000) ||
      !(open ? ['returnedNoPhoto','stillUsing'] : b.status==='Booked' ? ['notCollected','later','collectedNoPhoto'] : []).includes(outcome))
    fail('This response is unavailable. Check the booking status and time.');
  if (b.declarations?.some(d=>d.outcome===outcome)) fail('This declaration was already recorded.');
  const at=new Date(now).toISOString();
  if (outcome==='notCollected') {
    b.status='Cancelled'; b.cancelledAt=at;
  } else if (outcome==='later') {
    if (now>=end) fail('This reservation has ended.');
  } else {
    if (outcome==='collectedNoPhoto') {
      if (data.bookings.some(r=>(r.status==='Collected'||r.unverifiedClosure||r.unverifiedReturn)&&r.items.some(i=>b.items.some(j=>j.id===i.id))))
        fail('A loan is still open on this cart.');
      const qty=cmd.quantities;
      if (!qty||typeof qty!=='object'||Array.isArray(qty)||Object.keys(qty).some(id=>!b.items.some(i=>i.id===id)))
        fail('Select the trolleys collected.');
      let total=0;
      const counts=b.items.map(i=>{
        const n=qty[i.id]??0;
        if (!Number.isInteger(n)||n<0||n>i.capacity) fail('Invalid trolley quantity.');
        total+=n;
        return n;
      });
      if (!total||total>b.requested) fail('Check the total against the reservation.');
      const accessories={};
      for (const kind of ['styluses','headphones']) {
        const n=cmd.accessories?.[kind]??0;
        if (!Number.isInteger(n)||n<0||n>total||(!b[kind]&&n)) fail('Check accessory quantities.');
        accessories[kind]={out:n,returned:0};
      }
      b.items.forEach((item,i)=>item.out=counts[i]);
      b.accessories=accessories;
      b.status='Collected'; b.collectedBy=user.email; b.collectedAt=at;
    }
    if (outcome==='returnedNoPhoto') {
      b.status='Returned'; b.returnedAt=at; b.returnedBy=user.email;
      b.unverifiedClosure=true; b.closure='declared';
    }
    b.issue=true;
    b.issueNotes=[b.issueNotes,outcome+' · '+reason].filter(Boolean).join('\n');
    delete b.resolution;
  }
  (b.declarations??=[]).push({outcome,at,reason});
  data.events.push({id:crypto.randomUUID(),at,actor:user.email,action:'declare',detail:b.id+' · '+outcome+' · '+reason});
  return true;
}
