import { button, el } from './ui.js';
import { publishedView, readerSheet } from './published-view.js';
import { palReader } from './pal.js';
import { versions } from './plan-history.js';
import { officers } from './span-policy.js';
import { savedRows } from './ip.js';
import { rowName, inheritedPalTeachers, overridesPal } from './ip-policy.js';
import { tgSummary } from './tg.js';
import { days, timeRange } from './safety-policy.js';
import { listKeys, placementRoles } from './program-lists.js';

const column = (key, label, value = row => row[key]) => ({key, label, value});

function publication(root, ctx) {
  const {published, publishedReports} = ctx.state;
  const view = publishedView(root, published && {...published, reports: publishedReports});
  palReader(root, ctx);
  return view;
}

function plans(root, ctx) {
  const bar = el('div', null, 'toolbar');
  const label = el('label', 'View plan ');
  const select = el('select');
  for (const p of ctx.state.plans) select.add(new Option(p.name, p.id));
  select.value = ctx.selected || '';
  select.onchange = () => ctx.load(select.value);
  label.append(select);
  if (ctx.plan) bar.append(label);
  else bar.append(el('p', 'No plans are available.'));
  for (const title of ['Publications','Recovery points','Trash']) bar.append(button(title, () => versions(ctx, title)));
  bar.append(button('Refresh', () => location.reload()));
  root.append(bar);
  return readerSheet(root, 'plans', ctx.state.plans, [
    column('name','Plan'), column('revision','Revision'), column('start','Start'), column('end','End'),
    column('status','Status', p => p.id === ctx.state.published?.id && p.revision === ctx.state.published.revision
      ? 'Published' : 'Draft'), column('note','Notes'),
  ]);
}

function pal(root, ctx) {
  const {id, palFormTeachers} = ctx.plan;
  const bar = el('div', null, 'toolbar');
  bar.append(el('strong','Include P1 and P2 form teachers in PAL · ' + (palFormTeachers ? 'Yes' : 'No')));
  const {editors = [], blocked = []} = ctx.state.palAccess?.[id] || {};
  const box = el('section', null, 'pal-editors');
  box.append(el('h2', 'PAL editors · ' + ctx.plan.name));
  for (const email of editors) box.append(el('p', email));
  for (const email of blocked) box.append(el('p', email + ' · Access paused'));
  if (!editors.length && !blocked.length) box.append(el('p','No editors listed.'));
  root.append(bar, box);
  palReader(root, ctx, id);
}

function ip(root, ctx) {
  const plan = ctx.plan;
  const staff = new Map(plan.teachers.map(t => [t.id,t.ttbName]));
  const venues = new Map(plan.venues.map(v => [v.id,v.unit]));
  const exclusions = new Map(plan.exclusions.map(e => [e.teacherId, e]));
  const rows = savedRows(plan);
  function teacher(row, id, suffix = '') {
    const excluded = (row.levels ?? [row.level]).filter(level => exclusions.get(id)?.[level]);
    return (staff.get(id) || 'Unavailable') + suffix +
      (excluded.length ? ' · Excluded ' + excluded.join('/') : '');
  }
  const table = readerSheet(root, 'ip:' + plan.id, rows, [
    column('venue','Venue', r => venues.get(r.venueId) || ''),
    {...column('name','Class / TG', r => r.classId ? rowName(plan,r) :
      [rowName(plan,r), tgSummary(plan,rows,r)].filter(Boolean).join('\n')),pin:true},
    ...plan.subjects.map(s => column(s.id, s.short || s.name, r => [
      ...(overridesPal(r,s.id) ? ['[Manual only]'] : []),
      ...(r.teachers[s.id] || []).map(id => teacher(r,id)),
      ...inheritedPalTeachers(plan,r,s).map(id => teacher(r,id,' (FT)')),
    ].join('\n'))),
  ]);
  palReader(root, ctx, plan.id);
  return table;
}

function safety(root, {plan}) {
  const names = new Map(plan.teachers.map(t => [t.id,t.ttbName]));
  return readerSheet(root, 'safety:' + plan.id, plan.safety, [
    column('category','Category'),column('name','Duty'),column('time','Time',timeRange),
    ...days.map((day,i) => column(day,day,r => r.days.includes(i) ? names.get(r.teachers[i]) || '' : 'N/A')),
    column('description','Description'),
  ]);
}

function span(root, {plan}) {
  const staff = officers(plan);
  return readerSheet(root, 'span:' + plan.id, [...staff.values()], [
    column('name','Officer'), column('role','Role'),
    column('reporting','Reporting officer',r => staff.get(plan.span[r.id])?.name || ''),
  ]);
}

function assignments(kind) {
  return (root, {plan}) => {
    const staff = new Map(plan.teachers.map(t => [t.id,t.ttbName]));
    return readerSheet(root, 'assign-' + kind + ':' + plan.id, plan[kind], [
      {...column('name','Group', g => g.name + (g.imp ? ' (IMP)' : '')),pin:true},
      ...Object.entries(placementRoles(kind)).map(([role,title]) => column(role,title,g =>
        (plan.placements[kind]?.[g.id]?.[role] || []).map(id => staff.get(id) || 'Unavailable').join('\n'))),
    ]);
  };
}

export const readerPages = {
  'Published plan': publication, Plans: plans, PAL: pal, IP: ip,
  'Safety Duties': safety, 'Span of Control': span,
  ...Object.fromEntries(listKeys.map(kind => ['assign-' + kind, assignments(kind)])),
};
