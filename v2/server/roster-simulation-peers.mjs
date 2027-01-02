import {decideExchange,exchangeView,withPeerReservations,planExchange} from './roster-exchange.mjs';
import {Problem} from './classes.mjs';
import {peerHolds} from '../public/roster-peer-clock.js';

const stamp=at=>new Date(at+28800000).toISOString().slice(0,16);
const invalid=()=>new Problem('Choose a linked teacher and an available simulated request.');

// Surrogates are generated only for linked, unique accounts. This in-memory
// directory is never passed to a transport or returned to a browser.
export function simulationPeers({day,accounts=[],starts,peerStaff},keys,updateClock) {
  const date=day.date;
  const linked=new Set(accounts);
  const people=day.staff.filter(p=>linked.has(p.id)).map(p=>({
    id:p.id,name:p.name,email:'simulation.'+keys.get(p.id).toLowerCase()+'@gsps.edu.sg',
  }));
  const lookup=new Map(people.map(p=>[keys.get(p.id),p]));
  const project=Object.assign(d=>d,{profiles:()=>people});
  if (peerStaff) project.peer=day=>({...day,staff:peerStaff});
  const replies=new Map();
  let officers=[],exchange,serial=0;
  let released;
  const data=day=>({days:{[date]:day},exchange,...released});
  function view(day,actor,now) {
    const user=lookup.get(actor);
    if (!user) throw invalid();
    return exchangeView(data(day),people,user,starts,now,project)[date] || {blocks:[],requests:[]};
  }
  function roster(event){
    const list=event.officers;
    if (!Array.isArray(list) || list.some(k=>!lookup.has(k)) || new Set(list).size!==list.length) throw invalid();
    officers=[...list];
    return {outcome:'simulated duty team changed',officers};
  }
  function act(day,event,now) {
    const {actor,action}=event;
    const user=lookup.get(actor);
    if (!user || !['ask','accept','decline','withdraw'].includes(action)) throw invalid();
    let command;
    if (action==='ask') {
      const block=view(day,actor,now).blocks.find((_,i)=>event.block==='B'+(i+1));
      const recipient=lookup.get(event.recipient);
      if (!block || !recipient || !block.choices.some(p=>p.id===recipient.id)) throw invalid();
      command={action,date,id:block.id,recipientId:recipient.id};
    } else {
      if (!exchange?.requests.some(r=>r.id===event.request)) throw invalid();
      command={action,date,id:event.request,reason:'Simulated decline'};
    }
    let next;
    try {
      next=decideExchange(data(day),people,user,command,starts,now,project,{
        identifier:()=> 'Q'+(++serial),decline:(id,reason)=>replies.set(id,reason),
      });
    } catch {throw invalid();}
    exchange=next.exchange;
    const row=action==='ask'?exchange.requests.at(-1):exchange.requests.find(r=>r.id===command.id);
    return {day:refreshed(next.days[date],now),log:{outcome:'peer '+row.status,request:row.id,
      from:keys.get(row.from),to:keys.get(row.to),actor,label:row.label}};
  }
  function change(before,day,now) {
    if (!exchange?.requests.length) return day;
    // The timetable is immutable in this scenario. The altered absences
    // may split a block or remove cover, never change the underlying work.
    const work=new Map();
    exchange=planExchange(data(before),before,day,{starts,now,project,originalProject:project,old:work,current:work});
    return refreshed(day,now);
  }
  function refreshed(day,now) {
    if (!exchange?.requests.length) return day;
    // A cancelled absence or a new clash permanently closes the offer.
    // Recreating the same period cannot revive it or its earlier consent.
    const byId=new Map(exchangeView(data(day),people,{role:'admin'},starts,now,project)[date]?.requests.map(r=>[r.id,r]));
    exchange={...exchange,requests:exchange.requests.map(r=>{
      const status=byId.get(r.id)?.status;
      return ['expired','replaced'].includes(status) && r.status!==status ?
        {...r,status,retiredAt:new Date(now).toISOString()} : r;
    })};
    return withPeerReservations(data(day),starts,now,project).days[date];
  }
  function result(day,now,selected){
    const actor=selected ?? keys.get(day.absences.find(a=>linked.has(a.staff))?.staff) ?? lookup.keys().next().value;
    const personal=actor ? view(day,actor,now) : {blocks:[],requests:[]};
    const holds=peerHolds(day);
    const requests=personal.requests.map(r=>{
      const saved=exchange.requests.find(item=>item.id===r.id);
      return {key:r.id,retainedPeriods:r.retainedPeriods,mine:r.mine,incoming:r.incoming,status:r.status,label:r.label,
        from:keys.get(saved.from),to:keys.get(saved.to),holding:saved.rows.some(id=>holds.has(id)) && r.status==='pending',
        deadline:stamp(saved.reserveUntil),expires:stamp(saved.expiresAt),reason:replies.get(r.id)};
    });
    const blocks=personal.blocks.map((b,i)=>({key:'B'+(i+1),label:b.label,deadline:stamp(b.reserveUntil),
      choices:b.choices.map(p=>keys.get(p.id))})).filter(b=>b.choices.length);
    return {officers,linked:[...lookup.keys()],held:holds.size,peer:{actor,blocks,requests}};
  }
  return {lookup,data,project,act,roster,change,refreshed,result,
    onDuty:actor=>officers.includes(actor),
    released(data,issued){released=data;starts=updateClock(issued);},
    scheduled(next){exchange=next;},
    timed:()=>exchange?.requests.some(r=>r.status==='pending')};
}
