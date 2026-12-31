import { el, button, modal } from './ui.js';
import { today } from './suite-calendar-ui.js';

// Use a separate explicit action for creating, copying and revoking a link.
// No provider call or automatic clipboard write when a person is selected.
export function dutyLink(ctx, date, person) {
  if (!ctx.manageDutyLink || date !== today() || person.group !== 'Daily ad hoc') return;
  const eligible=ctx.data.visibility?.[date] && ctx.adHocContacts?.some(c=>c.id===person.id);
  const publication=ctx.data.archive?.findLast(r=>r.date===date);
  const rows=publication?.rows.filter(row=>row.coverStaffId===person.id);
  if (!rows?.length) return;
  return button('Private duties',()=>{
    const dialog=modal('Private duties · '+person.name);
    const result=el('div');
    const status=el('p');
    status.setAttribute('role','status');
    const act=async action=>{
      create.disabled=revoke.disabled=true;
      status.textContent='';
      dialog.error.textContent='';
      try {
        const response=await ctx.manageDutyLink({action,date,publication:publication.id,staff:person.id});
        result.replaceChildren();
        if (action==='revoke') {
          status.textContent='Link revoked.';
          return;
        }
        const link=new URL(response.path,location.origin);
        if (link.origin!==location.origin || link.pathname!=='/v2/roster/external' || !link.hash)
          throw Error('Could not verify the link. Revoke it and try again.');
        const box=el('input');
        box.setAttribute('aria-label','Private link');
        box.readOnly=true;
        box.autocomplete='off';
        box.value=link.href;
        result.append(el('p','Expires at midnight Singapore time.'),box,button('Copy link',async()=>{
          try {
            await navigator.clipboard.writeText(box.value);
            status.textContent='Copied. Share privately with '+person.name+'.';
          } catch {
            box.select();
            status.textContent='Copy the selected link.';
          }
        }));
      } catch (error) { dialog.error.textContent=error.message; }
      finally { create.disabled=!eligible; revoke.disabled=false; }
    };
    const create=button('Create new link',()=>act('issue'),'primary');
    const revoke=button('Revoke link',()=>act('revoke'));
    if (!eligible) {
      create.disabled=true;
      status.textContent='Show the published duties and check the mobile number in Contacts before creating a link.';
    }
    dialog.add(el('p',date+' · '+rows.map(r=>'P'+r.period).join(', ')),
      el('p','The teacher needs this link and their registered mobile number to read and acknowledge today’s duties. Share it privately. A new link replaces the old one.'),
      create,revoke,result,status);
    dialog.show();
  });
}
