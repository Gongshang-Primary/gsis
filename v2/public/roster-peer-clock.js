export const defaultPeerCutoff='06:00';

export function validPeerCutoff(value) {
  return typeof value==='string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
}

// The hold and the right to reply end independently. A policy edit must
// never reopen an expired hold or silently shorten a promise already made.
export function reserveUntil(day,firstBell,request) {
  const clock=request ? defaultPeerCutoff : day.policy?.peerCutoff ?? defaultPeerCutoff;
  const end=request?.reserveUntil ?? Date.parse(day.date+'T'+clock+':00+08:00');
  if (!Number.isFinite(end) || !Number.isFinite(firstBell)) return 0;
  return Math.min(end,firstBell,request?.expiresAt ?? firstBell);
}

export function peerHolds(state) {
  return new Map((state.peerReservations || []).flatMap(r=>
    (r.holds || []).map(h=>[h.demandId,h.until])));
}

// A previously open tab or offline view can still hold the old projection.
// This only expires holds. Creating any hold requires the server to recheck.
export function releaseDueHolds(day,now) {
  let changed=false;
  const remaining=[];
  for (const r of day.peerReservations || []) {
    const holds=r.holds?.filter(h=>h.until>now);
    if (!holds || holds.length===r.holds.length) remaining.push(r);
    else {
      changed=true;
      if (holds.length) remaining.push({...r,holds,periods:[...new Set(holds.map(h=>h.period))].sort((a,b)=>a-b)});
    }
  }
  if (!changed) return day;
  const {peerReservations,...next}=day;
  if (remaining.length) next.peerReservations=remaining;
  return next;
}
