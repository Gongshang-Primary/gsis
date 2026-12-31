import { awaitingCheck } from './suite-lord.js';
import { periodRange } from './lord-schedule.js';
import { button, el, modal } from './ui.js';
import { archiveFiles } from './suite-reign-files.js';

const quantity = (b) => [
  ...b.items.map(i => [i.name,i]),
  ...Object.entries(b.accessories || {}),
].map(([label,i]) => label + ' · ' + i.returned + ' of ' + i.out + ' returned').join(' / ');

function decision(ctx,b,redraw,label,action,job,outcome) {
  const m = modal(label);
  const revision = ctx.revision;
  const requestId = crypto.randomUUID();
  m.add(el('p',b.name + ' · ' + b.date + ' · ' + periodRange(b) + ' · ' + b.owner));
  let confirm, file;
  if (job) {
    m.add(el('p',job.filename || 'Booking email · ' + job.id.slice(0,8)));
    if (job.type === 'photo' && outcome === 'done') {
      file = m.field('Verified Drive file ID');
      file.required = true;
    }
    confirm = m.field(outcome === 'queued'
      ? 'I checked the destination and confirmed the previous job failed. Retry once.'
      : outcome === 'done' ? 'I verified the original delivery or stored file.'
        : 'I verified this email should be retired without another send.', '', 'checkbox');
  } else if (action === 'manualClose' || (action === 'resolveIssue' && awaitingCheck(b))) {
    m.add(el('p',quantity(b)));
    if (action === 'manualClose')
      m.add(el('p','Use the normal return with photos where possible. Manual closure opens an issue for review.'));
    confirm = m.field('I physically checked all outstanding devices and accessories are back.', '', 'checkbox');
  }
  if (confirm) confirm.required = true;
  const reason = m.field('Reason and action taken');
  reason.required = true;
  reason.maxLength = 300;
  m.submit(label,async () => {
    if (ctx.revision !== revision) throw Error('The booking changed. Select it again.');
    await ctx.save({id:b.id,action,requestId,reason:reason.value,checked:!!confirm?.checked,
      ...(job && {job:job.id,type:job.type,outcome,fileId:file?.value})});
    redraw(b.id);
  });
  m.show();
}

export function inspection(ctx,b,redraw,stamp) {
  const section = el('div');
  const decide = (label,action,job,outcome) =>
    button(label,()=>decision(ctx,b,redraw,label,action,job,outcome));
  if (b.issue) section.append(el('p','Open issue · ' + b.issueNotes));
  if (b.issue || (b.status === 'Returned' && awaitingCheck(b))) section.append(decide('Resolve issue','resolveIssue'));
  else section.append(decide('Report issue','raiseIssue'));
  if (b.status === 'Collected') section.append(decide('Close manually','manualClose'));
  if (b.collectedAt) section.append(el('p',quantity(b)));
  const jobs = (ctx.data.jobs || []).filter(j => j.booking === b.id);
  if (jobs.length) section.append(el('h3','Evidence and email'));
  for (const j of jobs) {
    const row = el('div');
    row.append(el('p',(j.filename || 'Booking email') + ' · ' + j.status));
    if (j.type === 'photo' && j.fileId && /^[\w-]+$/.test(j.fileId)) {
      const link = el('a','Inspect photo in Drive');
      link.href = 'https://drive.google.com/file/d/' + j.fileId + '/view';
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      row.append(link);
    }
    if (j.status === 'review') {
      row.append(decide('Confirm completed','recoverJob',j,'done'));
      if (j.type === 'photo' || b.status === 'Booked') row.append(decide('Retry','recoverJob',j,'queued'));
      if (j.type === 'mail') row.append(decide('Retire email','recoverJob',j,'cancelled'));
    }
    section.append(row);
  }
  const history = el('details');
  history.append(el('summary','Custody and issue history'));
  for (const event of (ctx.data.events || []).slice().reverse()) {
    if (!event.bookingIds?.includes(b.id) && !event.detail?.split(' · ').includes(b.id)) continue;
    history.append(el('p',[stamp(event.at),event.action,event.actor,event.detail.split(' · ')
      .filter(part => part !== b.id && part !== b.name).join(' · ')].join(' · ')));
  }
  for (const c of b.custody || []) {
    history.append(el('p',[stamp(c.at),c.action,c.issueNotes,c.comments,
      c.correctTrolleyDeclaration && 'Correct trolley confirmed',
      c.sameOrientationDeclaration && 'Orientation confirmed'].filter(Boolean).join(' · ')));
  }
  section.append(history);
  return section;
}

export function compareArchive(archive,ctx,bookings) {
  const {source,periodStart:start,periodEnd:end} = archive?.provenance || {};
  if (source !== 'GSiS V2 LORD' || ![start,end].every(d=>typeof d === 'string' && /^20\d\d-\d\d-\d\d$/.test(d) &&
    Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10) === d))
    throw Error('Choose a REIGN archive JSON file.');
  const batch = archiveFiles({bookings,events:ctx.data.events || [],revision:ctx.revision,email:ctx.user.email,start,end});
  const current = JSON.parse(batch.files.find(f=>f.mimeType === 'application/json').text);
  return Object.keys(current.sheets).filter(name =>
    JSON.stringify(archive.sheets?.[name]) !== JSON.stringify(current.sheets[name]));
}

export function archiveCheck(area,ctx,bookings) {
  const wrapper = el('section',null,'op-panel record-panel');
  const label = el('label','Compare a REIGN JSON archive with the current records ');
  const input = el('input');
  input.type = 'file';
  input.accept = '.json';
  const result = el('p','Runs on this device. No records are changed.');
  result.setAttribute('role','status');
  const revision = ctx.revision;
  input.onchange = async () => {
    const file = input.files[0];
    if (!file) return;
    try {
      if (file.size > 25000000) throw Error('Choose a file up to 25 MB.');
      const parsed = JSON.parse(await file.text());
      if (ctx.revision !== revision) throw Error('Records changed. Reopen REIGN.');
      const differences = compareArchive(parsed,ctx,bookings);
      result.textContent = differences.length
        ? 'Differences in ' + differences.join(', ') + '. Review later activity before recovery.'
        : 'All four transaction sheets match the loaded records for this period at revision ' + revision + '.';
    } catch (e) {
      result.textContent = e instanceof SyntaxError ? 'Choose a valid JSON file.' : e.message;
    }
  };
  label.append(input);
  wrapper.append(label,result);
  area.append(wrapper);
}
