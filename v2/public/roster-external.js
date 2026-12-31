// The fragment is never part of a network URL. Keep the link and number only
// in this page's memory, including during a retry after a lost response.
(() => {
  let token=location.hash.slice(1), mobile='', expiresAt, expiryTimer;
  history.replaceState(null,'',location.pathname);
  const form=document.querySelector('form');
  const number=document.querySelector('#mobile');
  const view=form.querySelector('button');
  const panel=document.querySelector('section');
  const status=document.querySelector('[role=status]');
  const list=panel.querySelector('ul');
  const ack=document.querySelector('#ack');
  function clear() {
    clearTimeout(expiryTimer);
    expiresAt=undefined;
    token=mobile=number.value='';
    panel.hidden=form.hidden=true;
    list.replaceChildren();
    document.querySelector('#date').textContent='';
    status.textContent='Open your private link again to check your duties.';
  }
  function checkExpiry() {
    if (expiresAt===undefined) return false;
    const remaining=expiresAt-Date.now();
    if (remaining>0) {
      clearTimeout(expiryTimer);
      expiryTimer=setTimeout(checkExpiry,Math.min(remaining,86400000));
      return false;
    }
    clear();
    status.textContent='This duty link expired at midnight Singapore time.';
    return true;
  }
  if (!/^[\w-]{43}$/.test(token)) return clear();
  window.addEventListener('pagehide',clear);
  // A phone can suspend timers while the guest page is in the background.
  document.addEventListener('visibilitychange',checkExpiry);
  window.addEventListener('focus',checkExpiry);
  form.hidden=false;
  status.textContent='';
  async function send(action) {
    if (view.disabled || !token) return;
    view.disabled=ack.disabled=true;
    status.textContent='Checking…';
    try {
      const response=await fetch('/v2/roster/api/external',{
        method:'POST',credentials:'omit',referrerPolicy:'same-origin',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({token,mobile,action}),
      });
      const data=await response.json();
      if (!token) return;
      if (!response.ok) {
        if (response.status===403) {
          list.replaceChildren();
          panel.hidden=true;
          form.hidden=false;
          mobile=number.value='';
          number.focus();
        }
        status.textContent=data.error;
        return;
      }
      if (action==='view') {
        expiresAt=Date.parse(data.date+'T16:00:00Z');
        if (checkExpiry()) return;
        document.querySelector('#date').textContent=new Date(data.date).toLocaleDateString('en-SG',{
          dateStyle:'full',timeZone:'Asia/Singapore',
        });
        list.replaceChildren();
        for (const row of data.periods) {
          const item=document.createElement('li'), period=document.createElement('strong');
          period.textContent='P'+row.period;
          item.append(period,[row.className,row.subject,row.venue].filter(Boolean).join(' · '));
          list.append(item);
        }
        form.hidden=true;
        panel.hidden=false;
      }
      ack.hidden=data.acknowledged;
      if (data.acknowledged) token=mobile='';
      status.textContent=data.acknowledged?'Duties acknowledged.':'Check each period before you acknowledge.';
    } catch {
      if (!token) return;
      status.textContent=action==='ack'?'Acknowledgement unconfirmed. Try again to check.':'Unable to connect. Try again.';
    } finally {
      view.disabled=ack.disabled=false;
    }
  }
  form.onsubmit=event=>{
    event.preventDefault();
    if (view.disabled) return;
    const input=number.value.replace(/[ +()-]/g,'');
    if (!/^(65)?[89]\d{7}$/.test(input)) {
      status.textContent='Enter a Singapore mobile number.';
      return;
    }
    mobile=input;
    send('view').then(()=>{ if (form.hidden) number.value=''; });
  };
  ack.onclick=()=>send('ack');
})();
