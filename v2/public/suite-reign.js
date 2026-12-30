import { el, button, modal } from './ui.js';
import { today, dateControl } from './suite-calendar-ui.js';
import { prepareDrive } from './suite-drive.js';
import { archiveFiles } from './suite-reign-files.js';
import { connectArchive } from './suite-reign-drive.js';

function link(label, url) {
  const node = el('a', label);
  node.href = url;
  node.rel = 'noopener noreferrer';
  node.target = '_blank';
  return node;
}
function download(file) {
  const node = el('a');
  node.download = file.name;
  node.href = URL.createObjectURL(new Blob([file.text], { type: file.mimeType }));
  node.click();
  setTimeout(() => URL.revokeObjectURL(node.href), 1000);
}
export function reign(area, ctx, bookings) {
  const {
    reignFolderId: id,
    googleClientId,
    revision,
    user: { email },
  } = ctx;
  const visible = () => area.isConnected && ctx.revision === revision;
  const box = el('section', null, 'op-panel record-panel'),
    head = el('div', null, 'panel-heading'),
    body = el('div', null, 'panel-body');
  head.append(el('h2', 'REIGN · Equipment records'));
  box.append(head, body);
  area.append(box);
  const destination = el('p'),
    summary = el('strong'),
    state = el('p'),
    rows = el('div', null, 'reign-files');
  state.setAttribute('role', 'status');
  const tools = el('div', null, 'toolbar'),
    dates = el('div', null, 'toolbar');
  const start = dateControl('From', '', reset);
  const prior = (ctx.data.events || []).filter(e=>e.action==='closePeriod').at(-1);
  const periodStart = prior ? new Date(Date.parse(prior.end)+86400000).toISOString().slice(0,10) : '';
  start.value = periodStart;
  const end = dateControl('Through', today(), reset);
  end.max = start.max = today();
  start.onchange = end.onchange = reset;
  const from = el('label', 'From '),
    through = el('label', 'Through ');
  from.append(start);
  through.append(end);
  dates.append(from, through);
  let batch, drive;
  const connect = button('Connect Google Drive', async () => {
    if (drive) {
      drive = null;
      state.textContent = 'Drive disconnected.';
      draw();
      return;
    }
    tools.inert = true;
    state.textContent = 'Checking your account and folder access…';
    try {
      drive = await connectArchive(ctx, visible);
      state.textContent = 'Connected as ' + email + '.';
    } catch (e) {
      state.textContent = e.message;
    } finally {
      tools.inert = false;
      draw();
    }
  });
  const upload = button(
    'Export to Google Drive',
    () => {
      if (!visible() || !drive) return;
      const m = modal('Export REIGN records?');
      m.add(
        el('p', 'Save in ' + drive.folder.name + ' using ' + email + '.'),
        el('p', summary.textContent),
        el(
          'p',
          batch.provenance.periodStart +
            ' to ' +
            batch.provenance.periodEnd +
            ' · ' +
            (3 - batch.files.filter((f) => f.url).length) +
            ' files remaining.',
        ),
        el(
          'p',
          'People with access to this folder can read borrower identities and notes. All live records remain in GSiS.',
        ),
      );
      m.submit('Export records', async () => {
        if (!visible()) throw Error('Records changed. Reopen REIGN.');
        const response = await fetch('./api/state', { cache: 'no-store', redirect: 'error' });
        const fresh = response.ok ? await response.json() : null;
        if (
          !visible() ||
          fresh?.user?.role !== 'admin' ||
          fresh.user.email !== email ||
          fresh.revision !== revision ||
          fresh.reignFolderId !== id
        )
          throw Error('Records, folder or access changed. Refresh OVERLORD before exporting.');
        await drive.checkFolder();
        for (const file of batch.files) {
          if (file.url) continue;
          file.url = await drive.write(file);
          draw();
        }
        state.textContent = 'All three files verified in the configured REIGN folder.';
      });
      m.show();
    },
    'primary',
  );
  const close = button('Close verified period', () => {
    if (!visible() || !batch || !drive) return;
    const preview = batch, day = today();
    const m=modal('Close REIGN through '+day+'?');
    m.add(el('p',summary.textContent),el('p','Confirm the three exported files. This closes the logging period and locks past booking dates. Existing history is retained.'));
    const input=m.field('Type CLOSE '+day,'');
    const requestId=crypto.randomUUID();
    m.submit('Close period',async()=>{
      if (!visible() || preview!==batch || input.value!=='CLOSE '+day || start.value!==periodStart || end.value!==day)
        throw Error('Check the confirmation and current period.');
      await drive.checkFolder();
      for (const file of preview.files) {
        if (!file.driveId || !file.url || await drive.write(file)!==file.url) throw Error('Archive verification failed.');
      }
      await ctx.save({action:'closePeriod',requestId,confirmation:input.value,end:day,folder:id,
        count:preview.provenance.statistics.bookings,files:preview.files.map(f=>f.driveId)});
      location.reload();
    });
    m.show();
  });
  const configured = /^[\w-]{5,200}$/.test(id || '');
  function draw() {
    const done = batch?.files.filter((f) => f.url).length || 0;
    destination.replaceChildren(
      configured
        ? link(
            drive?.folder.name || 'Open REIGN archive folder',
            'https://drive.google.com/drive/folders/' + id,
          )
        : 'The REIGN archive folder is not configured.',
    );
    connect.disabled = !configured || !googleClientId;
    connect.textContent = drive ? 'Disconnect Drive' : 'Connect Google Drive';
    upload.disabled = !drive || !batch || done === 3;
    close.disabled = !drive || done!==3 || start.value!==periodStart || end.value!==today() || !batch?.provenance.statistics.bookings;
    rows.replaceChildren();
    for (const file of batch?.files || []) {
      const row = el('div');
      row.append(
        button('Download ' + file.name.split('_')[1], () => download(file)),
        el('span', file.name),
      );
      if (file.url) row.append(link('Verified', file.url));
      rows.append(row);
    }
  }
  function reset() {
    batch = null;
    state.textContent = '';
    try {
      if (!end.value) throw Error('Choose an end date.');
      const next = archiveFiles({
        bookings,
        events: ctx.data.events || [],
        revision,
        email,
        start: start.value,
        end: end.value,
      });
      const s = next.provenance.statistics;
      if (!s.bookings && !s.events) throw Error('No records in this period.');
      batch = next;
      summary.textContent =
        s.bookings +
        ' bookings · ' +
        s.movementSessions +
        ' sessions · ' +
        s.trolleyRecords +
        ' trolley records · ' +
        s.events +
        ' events';
    } catch (e) {
      summary.textContent = e.message;
    }
    draw();
  }
  tools.append(connect, upload, close);
  body.append(el('p',(prior?'Closed through '+prior.end+'. ':'')+'Close after 18:00 Singapore time once all loans, issues and delivery jobs are settled. Verify the three Drive files first.','muted'));
  body.append(
    el(
      'p',
      'Export a snapshot by booking date through today, Singapore time. Leave From blank for the full history. Current quantities and statuses are included. No records are deleted.',
    ),
    dates,
    summary,
    destination,
    tools,
    state,
    rows,
    el(
      'p',
      'If Drive cannot open the existing archive folder, select it in Google Picker. Ask your administrator to enable Picker and configure its browser key if needed. You can also download the three files here. Keep them secure.',
      'muted',
    ),
  );
  reset();
  if (googleClientId && configured) prepareDrive().catch((e) => (state.textContent = e.message));
  else if (configured)
    state.textContent = 'Google Drive sign in is not configured. Download the files instead.';
  return {
    destroy() {
      drive = null;
    },
  };
}
