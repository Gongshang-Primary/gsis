import { el, button, modal, alias } from './ui.js';
import { sheet } from './table.js';
import { prepareDrive, connectDrive, uploadPrivate } from './suite-drive.js';

export const timeSG = (at) => new Date(at).toLocaleString('en-SG', { timeZone: 'Asia/Singapore' });
function restore(ctx, entry, publication) {
  const m = modal(publication ? 'Republish version' : 'Recover as new plan');
  m.add(el('p', entry.name + ' · r' + entry.revision + ' · ' + timeSG(entry.at)));
  if (publication) {
    m.add(
      el(
        'p',
        'This immediately replaces the published version for connected modules. Saved plans stay unchanged.',
      ),
    );
    m.submit('Republish', async () => {
      await ctx.mutate('republish', { edition: entry.id });
      ctx.status('Republished ' + entry.name + ' · r' + entry.revision);
    });
  } else {
    const input = m.field('Plan name', entry.name.slice(0, 180) + ' recovered');
    input.required = true;
    input.maxLength = 200;
    m.add(
      el(
        'small',
        'This creates a separate draft. The original plan and the published version stay unchanged.',
      ),
    );
    m.submit('Recover', async () => {
      await ctx.mutate('recover', { point: entry.id, name: input.value.trim() });
      ctx.status('Recovered ' + input.value.trim() + ' as a draft');
    });
  }
  m.show();
}

export function showList(ctx, title, lookup, render, empty) {
  const m = modal(title, true);
  const loading = el('p', 'Loading…', 'muted');
  const grid = el('div');
  m.add(loading, grid);
  m.show();
  const dialog = grid.closest('dialog');
  lookup()
    .then((rows) => {
      if (!dialog.open) return;
      if (!rows.length) {
        loading.textContent = empty;
        return;
      }
      const columns = render(m);
      const table = sheet(grid, { key: title, rows: rows.map((r, i) => ({ ...r, id: r.id ?? i })), columns });
      loading.replaceChildren(
        button('Compact', () => table.compact()),
        button('Columns', (e) => table.columnsMenu(e.currentTarget)),
      );
      dialog.addEventListener('close', () => table.destroy(), { once: true });
    })
    .catch((e) => {
      loading.remove();
      m.error.textContent = e.message;
    });
}
export function versions(ctx, title) {
  const publication = title === 'Publications';
  const lookup = async () =>
    publication
      ? (await ctx.request('editions', {})).editions
      : (await ctx.request('points', {})).points.filter(
          (row) => (row.kind === 'Trash') === (title === 'Trash'),
        );
  showList(
    ctx,
    title,
    lookup,
    (m) => [
      { key: 'name', label: 'Plan', value: (r) => r.name },
      { key: 'revision', label: 'Revision', value: (r) => r.revision },
      { key: 'time', label: 'Time (SG)', value: (r) => timeSG(r.at), sortValue: (r) => r.at },
      ...(publication
        ? []
        : [
            { key: 'actor', label: 'User', value: (r) => alias(r.actor) },
            { key: 'kind', label: 'Reason', value: (r) => r.kind },
          ]),
      ...(ctx.user.role === 'user' || (!publication && ctx.user.role !== 'admin') ? [] : [{
        key: 'action',
        label: 'Action',
        render: (r) =>
          button(publication ? 'Republish' : 'Recover as new plan', () => {
            m.close();
            restore(ctx, r, publication);
          }),
      }]),
    ],
    'No records yet.',
  );
}
export function details(ctx, plan, event) {
  const admin = ctx.user.role === 'admin';
  function value(v) {
    const text =
      typeof v === 'object' && v !== null
        ? JSON.stringify(v, (key, x) => (!admin && key === 'staffId' ? undefined : x))
        : String(v ?? '');
    return admin ? text : text.replace(/[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}/gi, '[record]');
  }
  showList(
    ctx,
    'Changes · r' + event.revision,
    async () => {
      const { fields } = await ctx.request('details', { id: plan.id, revision: event.revision });
      return fields.filter((r) => admin || !r.field.split('.').includes('staffId'));
    },
    () =>
      ['field', 'before', 'after'].map((key, i) => ({
        key,
        label: ['Field', 'Before', 'After'][i],
        value: (r) => value(r[key]),
      })),
    'No individual changes recorded.',
  );
}
export function reverse(ctx, plan, action) {
  const label = action === 'undoSave' ? 'Undo save' : 'Redo save';
  const m = modal(label + ' · ' + plan.name);
  m.add(
    el('p', label + ' for the most recent saved edit in this tab? The published version stays unchanged.'),
  );
  m.submit(label, async () => {
    await ctx.mutate(action, { id: plan.id, revision: plan.revision });
    ctx.status(label + ' completed · ' + plan.name);
  });
  m.show();
}
export function driveBackup(ctx, plan) {
  const m = modal('Back up to Google Drive');
  m.add(
    el('p', plan.name + ' · r' + plan.revision),
    el(
      'p',
      'Save a private JSON copy to your school account. It includes staff IDs and notes. Unsaved changes and plan history are excluded.',
    ),
  );
  const email = ctx.user.email;
  if (ctx.state.googleClientId) prepareDrive().catch(() => {});
  let data;
  m.submit('Back up', async () => {
    await connectDrive(ctx.state.googleClientId, email);
    data ??= await ctx.request('backup', { id: plan.id });
    if (data.plan.revision !== plan.revision)
      throw Error('Plan changed. Close and reopen the backup dialog.');
    const name = 'GSiS Deploy ' + plan.name + ' r' + plan.revision + '.json';
    const receipt = await uploadPrivate({
      id: data.id,
      name,
      text: JSON.stringify(data, null, 2),
      mimeType: 'application/json',
    });
    const saved = modal('Backup verified');
    const link = el('a', 'Open in Google Drive');
    link.href = receipt.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    saved.add(el('p', name), link);
    saved.show();
    ctx.status('Backup verified · ' + plan.name);
  });
  m.show();
}
