import { el } from './ui.js';
export function pal(root, ctx) {
  const label = el('label', null, 'pal-setting');
  const toggle = el('input');
  toggle.type = 'checkbox';
  toggle.setAttribute('role', 'switch');
  label.append(toggle, 'Include P1 and P2 form teachers in their class’s PAL lessons');
  root.append(label);
  let busy = false;
  function update() {
    if (!label.isConnected) return;
    if (!busy) toggle.checked = ctx.plan.palFormTeachers;
    toggle.disabled = busy || !ctx.online || ctx.user.role !== 'admin';
    label.title = ctx.user.role === 'admin' ? '' : 'Only Administrators can change PAL';
  }
  toggle.onchange = async () => {
    const enabled = toggle.checked;
    busy = true;
    update();
    try {
      await ctx.mutate('pal', { id: ctx.plan.id, revision: ctx.plan.revision, enabled });
      ctx.status('PAL form teachers ' + (enabled ? 'enabled' : 'disabled'));
    } catch (e) {
      ctx.alert(e.message);
    } finally {
      busy = false;
      update();
    }
  };
  update();
  return {
    update,
    destroy() {
      label.remove();
    },
  };
}
