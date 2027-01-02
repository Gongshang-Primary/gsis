// The browser can propose a cover, never the editor identity or decision history.
// These records share the roster revision transaction but stay out of submitted data.
import { Problem } from './classes.mjs';
import { contacts } from './wa-directory.mjs';
import { publicationTimes, readInterval } from './roster-duty-times.mjs';
import { dutyIdentities } from './roster-duty-identity.mjs';
import { recordedCover } from '../public/roster-daily-log.js';
import { display, schedule } from '../public/suite-roster-policy.js';
export function setupAllocationLogs(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS roster_edits(
    date TEXT, demand TEXT, revision INTEGER, detail TEXT, PRIMARY KEY(date,demand,revision))`);
  sql.exec(`CREATE TABLE IF NOT EXISTS roster_logs(
    id TEXT PRIMARY KEY, shared INTEGER, detail TEXT)`);
}

const clean = (value) => String(value || '').replace(/\S+@\S+/g, '[redacted]').replace(/[\x00-\x1f]/g, ' ');
function byDemand(day) {
  const result = new Map(day?.assignments.map(a => [a.demandId,a]) || []);
  for (const id of day?.manualBlank || []) result.set(id,{origin:'Manual blank'});
  for (const id of day?.manualNoCover || []) result.set(id, {origin:'No relief',overrideReason:day.noCoverReasons?.[id]});
  return result;
}
const cover = (day, a) => clean(day?.staff.find((p) => p.id === a?.staffId)?.name) || 'Unfilled';
const visible = (data, date) => data.visibility?.[date] === true && !!data.published?.[date];
const latest = (data) => new Map((data.archive || []).map((r) => [r.date, r]));
const line = (r,showDisposition) =>
  ['P' + r.period, r.className, r.subject, r.venue, showDisposition ? recordedCover(r,'Unfilled') : r.cover || 'Unfilled', r.origin]
    .filter(Boolean).map(clean).join(' | ');

const lesson = r => ['P' + r.period, r.className, r.subject, r.venue].filter(Boolean).map(clean).join(' · ');
const outcome = r => [r.cover, r.origin, r.charge === 0 && 'Combined · 0 R'].filter(Boolean).map(clean).join(' · ');
const signed = (revision, now) => ' | revision ' + revision + ' | ' +
  new Date(now).toLocaleString('en-SG', {timeZone:'Asia/Singapore'}) + ' SGT';

// A demand ID survives edits to class, subject, venue and shared membership.
// Compare the effective lesson in the save transaction. Only the boundary and
// public lesson label go into history, never the underlying staff links.
function lessonsByDemand(day) {
  if (!day || (!day.absences?.length && !day.recess)) return new Map();
  const state = schedule(day);
  const result=dutyIdentities(day,state);
  for (const row of display(day,state)) result.get(row.id).label=lesson(row);
  return result;
}

// A run may keep, reopen or replace an existing decision. Capture its actual
// outcomes here. The immutable run already holds the ranking evidence. Use a
// reserved non-demand prefix and bounded batches to stay within SQLite limits.
function captureRun(sql, day, run, revision, actor, previous) {
  const prior = byDemand(previous);
  const selected = new Set(run.selections?.map(choice => choice.demandId));
  const rows = display(day).map(r => {
    // A late report can remove a prior automatic duty even in Fill gaps.
    // A later unsuccessful retry must not take credit for reopening it.
    const status = selected.has(r.id) ? 'selected' :
      r.origin !== 'Unfilled' ? 'retained' : prior.has(r.id) ? 'reopened' : 'open';
    return { id:r.id, lesson:lesson(r), result:outcome(r), status };
  });
  for (let i = 0; i < Math.max(rows.length,1); i += 256) {
    sql.exec('INSERT INTO roster_edits VALUES(?,?,?,?)', day.date, '#' + i, revision,
      JSON.stringify({ run:run.id, tracked:true, actor, rows:rows.slice(i,i+256) }));
  }
}

// A completed cell has one actor and one immutable receipt. Its private
// accounting belongs to reviewers. The staff copy shows the final choice.
export function recordManualCell(sql,day,demand,receipt) {
  const {actor,revision,at,before,after,accounting,id,action}=receipt;
  const label=receipt.agreement ? 'Replaced peer cover' : {assign:'Assigned',reassign:'Reassigned',combine:'Combined lesson',
    clear:'Cleared and held',skip:'No relief',resume:'Returned to Auto'}[action];
  const heading=label+' by '+actor+signed(revision,at);
  const name=choice=>['No relief','Manual blank'].includes(choice?.origin) ? choice.origin :
    cover(day,choice)+(choice ? ' ('+choice.origin+(choice.charge===0 ? ', combined' : '')+')' : '');
  const facts=accounting.map(({staffId,before:b,after:a,warnings})=>{
    const measure=(title,key)=>title+' '+(b[key] ?? 'unverified')+' → '+(a[key] ?? 'unverified')+
      (a.limits[key]!=null ? ' (limit '+a.limits[key]+')' : '');
    return [cover(day,{staffId}),measure('R','remaining'),measure('Relief','relief'),
      measure('Daily total','total'),measure('Consecutive','consecutive'),
      ...(a.limits.weekly!=null ? [measure('Weekly','weekly')] : []),...warnings].join(' · ');
  });
  const transition=name(before)+' → '+name(after);
  const kept=receipt.agreement?.retainedPeriods || [];
  const agreement=receipt.agreement ? ['Accepted '+receipt.agreement.decidedAt,
    kept.length ? 'Peer keeps '+kept.map(p=>'P'+p).join(', ') : 'No peer periods left in this agreement'] : [];
  const change=[transition,...agreement,...facts,'Receipt '+id].join(' | ');
  const text=heading+' | '+name(after);
  const labelText=lesson({period:demand.period,className:demand.classId,subject:demand.subject,venue:demand.venueId});
  sql.exec('INSERT INTO roster_edits VALUES(?,?,?,?)',day.date,demand.id,revision,
    JSON.stringify({tracked:true,heading,change,text,lesson:labelText,
      ...(before?.origin==='automatic' && {replaces:before.staffId,transition}),
      ...(after?.staffId && {assignedBy:actor,provider:after.staffId})}));
  return {revision,heading,rows:[{id:demand.id,lesson:labelText,text:change}]};
}

export function recordScheduledAllocation(sql, day, report, revision, now, previous) {
  setupAllocationLogs(sql);
  captureRun(sql, day, report, revision, 'Scheduler' + signed(revision, now), previous);
}

function captureEdits(sql, before, data, actor, revision, command, email, stamp) {
  let editor;
  function editorFor(date) {
    // Snapshot at the time of the change. A later publication may have a
    // different duty team, directory or publisher.
    if (editor === undefined) {
      const found = contacts(sql).filter(p => p.email?.trim().toLowerCase() === email);
      const name = found.length === 1 && found[0].name?.trim();
      editor = name && !/[@|\x00-\x1f]|(?:\d[ -]?){8}/.test(name) ? name : '';
    }
    if (!editor) return actor;
    return editor + (before.onDuty?.[date]?.includes(email) ? ' (SMC duty)' : '') + stamp;
  }
  const peer = Object.hasOwn(command, 'lessonAction');
  const release = Object.hasOwn(command, 'releaseAbsence');
  const clear = command.overrideClear;
  const auto = data.runs?.[before.runs?.length || 0];
  if (auto) captureRun(sql, data.days[auto.date], auto, revision, editorFor(auto.date), before.days[auto.date]);
  for (const [date, day] of Object.entries(data.days || {})) {
    const old = before.days?.[date];
    if (date === auto?.date || old === day) continue;
    const prior = byDemand(old);
    const current = byDemand(day);
    if (!prior.size && !current.size && !old?.absences?.length && !old?.recess) continue;
    if (JSON.stringify(old) === JSON.stringify(day)) continue;
    const was = lessonsByDemand(old);
    const now = lessonsByDemand(day);
    for (const id of new Set([...was.keys(), ...current.keys()])) {
      const a = prior.get(id);
      const b = current.get(id);
      const applying=command.applyStapler?.date===date;
      const key=applying ? 'work' : 'key';
      const reset = was.has(id) && was.get(id)[key] !== now.get(id)?.[key];
      const unchanged = a?.staffId === b?.staffId && a?.origin === b?.origin &&
        a?.charge === b?.charge && a?.overrideReason === b?.overrideReason;
      if (reset && a?.manualReceiptId && a.manualReceiptId===b?.manualReceiptId)
        throw new Problem('Clear the manual cover before changing this lesson. Review and assign the revised lesson separately.',409);
      if (unchanged && !reset) continue;
      const action = applying ? 'STAPLER relief review' : release ? 'Draft cover released' : unchanged ? 'Lesson changed' : peer ? 'Peer exchange' :
        b?.charge === 0 ? 'Combined lesson' : 'Manual override';
      const from = cover(old, a) + (a ? ' (' + a.origin + ')' : '');
      const to = cover(day, b) + (b ? ' (' + b.origin + ')' : '');
      const reason = clean(!b && clear?.date === date && clear.demandId === id ? clear.reason : b?.overrideReason).trim();
      const heading = action + ' by ' + (peer || release ? actor : editorFor(date));
      const why = applying || peer || release || unchanged ? '' : ' | Reason: ' + (reason || 'not recorded');
      const change = unchanged ? 'Earlier decisions no longer apply.' :
        from + ' → ' + (release ? 'Removed' : to) + why;
      // Only the final applicable choice belongs in a staff log. Do not carry
      // a replaced manual choice or an old lesson's provider into that log.
      const text = !applying && !release && !unchanged && (heading + ' | ' + to + why);
      const replaces = !reset && a?.origin === 'automatic' && a.staffId;
      sql.exec('INSERT INTO roster_edits VALUES(?,?,?,?)', date, id, revision,
        JSON.stringify({ tracked:true, reset:reset || (applying && !b), unchanged, heading, change,
          ...(!peer && !release && !unchanged && editor && ['manual','smc'].includes(b?.origin)
            ? {assignedBy:editor, provider:b.staffId} : {}),
          lesson:(now.get(id) || was.get(id))?.label, ...(text && {text}), ...(replaces && {replaces}) }));
    }
  }
}

function explain(sql, data, record) {
  const selected = new Map(), edits = new Map();
  const runs = new Map((data.runs || []).filter(run=>run.date===record.date).map(run=>
    [run.id,new Map((run.selections || []).map(s=>[s.demandId,{...s,run}]))]));
  for (const {demand,detail} of sql.exec('SELECT demand,detail FROM roster_edits WHERE date=? ORDER BY revision',record.date)) {
    const edit = JSON.parse(detail);
    if (!edit.tracked) continue; // Earlier records cannot establish continuity.
    if (edit.run) {
      for (const {id,status} of edit.rows) {
        if (status !== 'selected' && status !== 'reopened') continue;
        const choice=runs.get(edit.run)?.get(id);
        if (choice && status==='selected') selected.set(id,{...choice,actor:edit.actor});
        else selected.delete(id);
        edits.delete(id);
      }
    } else {
      if (edit.reset) {
        selected.delete(demand);
        edits.delete(demand);
      }
      if (edit.text) {
        const replaces = edit.replaces && edit.replaces === selected.get(demand)?.staffId;
        if (!replaces) selected.delete(demand);
        edits.set(demand,{ text:replaces ? edit.heading + ' | ' + (edit.transition ?? edit.change) : edit.text,
          assignedBy:edit.assignedBy, provider:edit.provider });
      }
    }
  }
  const assignedBy = [];
  const decisions = record.rows.map((row) => {
    const choice = selected.get(row.id);
    const lines = [];
    if (choice && (row.origin === 'automatic' ? choice.staffId === row.coverStaffId : edits.has(row.id))) {
      const { run } = choice;
      lines.push('Automatic selection | ' + run.mode + ' | Run ' + run.id + ' | ' + clean(choice.why),
        choice.actor ? 'Run by '+clean(choice.actor) : 'Run operator not recorded.');
    }
    const edit = edits.get(row.id);
    if (edit) lines.push(edit.text);
    if (edit?.assignedBy && row.coverStaffId === edit.provider)
      assignedBy.push([row.id, edit.assignedBy]);
    return lines.join('\n') || (row.cover || row.origin === 'No relief'
      ? 'Limited evidence. No verified decision for this lesson.' : 'No cover assigned.');
  });
  return {decisions, assignedBy};
}

// Saved reasons are positional. If any row is missing, even the first
// surviving reason may describe a different lesson.
export function alignedDecisions(rows,decisions) {
  return Array.isArray(decisions) && decisions.length===rows.length &&
    decisions.every(value=>typeof value==='string');
}

// The assigning officer is saved by demand ID. Conflicting names cannot
// be resolved using today's duty team or by taking the last entry.
export function publicationAuthors(entries) {
  if (!Array.isArray(entries)) return;
  const authors=new Map();
  for (const entry of entries) {
    if (!Array.isArray(entry) || entry.length!==2 ||
        !entry.every(value=>typeof value==='string' && value.trim()) || authors.has(entry[0])) return;
    authors.set(entry[0],entry[1]);
  }
  return authors;
}

function stored(sql, id) {
  const [row] = sql.exec('SELECT shared,detail FROM roster_logs WHERE id=?', id);
  return row && { shared: row.shared, ...JSON.parse(row.detail) };
}

const publicationHeading = value => typeof value==='string' && value.trim()
  ? value : 'Limited evidence. The publication details were not recorded.';

const legacy = (record) => ({
  header: 'Limited evidence. This publication predates decision tracking.',
  decisions: record.rows.map(() => ''),
});

function markVisible(sql, data, record) {
  if (!record || !visible(data, record.date)) return;
  const [row] = sql.exec('SELECT shared FROM roster_logs WHERE id=?', record.id);
  if (!row)
    sql.exec('INSERT INTO roster_logs VALUES(?,1,?)', record.id, JSON.stringify(legacy(record)));
  else if (!row.shared) sql.exec('UPDATE roster_logs SET shared=1 WHERE id=?', record.id);
}

export function recordAllocationLogs(sql, before, data, user, revision, command) {
  const prior = latest(before);
  const record = data.archive?.[before.archive?.length || 0];
  // Only visibility transitions and new publications can alter the staff history.
  for (const [date, current] of prior) {
    if (date === record?.date || visible(before, date) === visible(data, date)) continue;
    markVisible(sql, before, current);
    markVisible(sql, data, current);
  }
  const publishedAt = Date.now();
  const stamp = signed(revision, publishedAt);
  const actor = user.email.split('@')[0] + stamp;
  const release = Object.hasOwn(command, 'releaseAbsence');
  captureEdits(sql, before, data, actor, revision, command, user.email, stamp);
  if (record) {
    markVisible(sql, before, prior.get(record.date));
    let decisions, assignedBy, periodTimes, accountLinks = !release;
    if (release) {
      // A release republishes a subset of the previous snapshot. The current
      // draft may contain private edits and must never supply its evidence.
      const old = prior.get(record.date);
      const saved = old && stored(sql, old.id);
      periodTimes = saved?.periodTimes;
      accountLinks = saved?.accountLinks === true;
      const byId = new Map();
      if (old && alignedDecisions(old.rows,saved?.decisions))
        old.rows.forEach((row,i)=>byId.set(row.id,saved.decisions[i]));
      decisions = record.rows.map((r) => byId.get(r.id) || 'Limited evidence.');
      const authors = publicationAuthors(saved?.assignedBy) ?? new Map();
      assignedBy = record.rows.filter(r => authors.has(r.id)).map(r => [r.id, authors.get(r.id)]);
    } else {
      ({decisions, assignedBy} = explain(sql, data, record));
      periodTimes = publicationTimes(sql,before,record,publishedAt);
    }
    const header = (release ? 'Cover released by ' : 'Published by ') + actor;
    sql.exec('INSERT INTO roster_logs VALUES(?,0,?)', record.id, JSON.stringify({
      header, decisions, assignedBy, revision, release, accountLinks, publishedAt, periodTimes,
      staffVisible:visible(data,record.date), showIntervals:true, showDisposition:true,
    }));
    markVisible(sql, data, record);
  }
}

// Build this separately from the staff and Drive logs. Only a saved revision
// orders events. Client clocks and the current duty list cannot date or name
// an old decision, even if it produced the same cover as today's draft.
function reviewerTrail(sql, data, user) {
  const authorised = date => user.role === 'admin' ||
    (['power','user'].includes(user.role) && !!user.email && data.onDuty?.[date]?.includes(user.email));
  const dates = Object.keys(data.days || {}).filter(authorised);
  const trail = Object.fromEntries(dates.map(date => [date, []]));
  if (!dates.length) return trail;
  const runs = new Map();
  for (let start=0; start<dates.length; start+=80) {
    const batch = dates.slice(start,start+80);
    const query = 'SELECT date,demand,revision,detail FROM roster_edits WHERE date IN (' +
      batch.map(() => '?').join(',') + ') ORDER BY revision, length(demand), demand';
    for (const {date,demand,revision,detail} of sql.exec(query,...batch)) {
      const saved = JSON.parse(detail);
      if (saved.run) {
        if (!runs.has(saved.run)) runs.set(saved.run,{date,revision,actor:saved.actor,tracked:saved.tracked,rows:[]});
        runs.get(saved.run).rows.push(...saved.rows);
      } else {
        trail[date].push({
          revision, heading:saved.heading || 'Saved change',
          rows:[{id:demand, lesson:saved.lesson, text:saved.change || saved.text || 'Limited evidence.',
            ...(saved.reset && { reset:true }), ...(saved.unchanged && { unchanged:true }),
            ...(!saved.tracked && { unverified:true })}],
        });
      }
    }
  }
  for (const run of data.runs || []) {
    if (!Object.hasOwn(trail,run.date)) continue;
    const saved = runs.get(run.id);
    const picks = new Map((run.selections || []).map(s => [s.demandId,clean(s.why)]));
    const recorded = saved?.date === run.date;
    const alternatives = new Map((run.review?.rows || []).map(row => [row.id,clean(row.text)]));
    const evidence = id => ' · ' + (alternatives.get(id) ||
      (run.review ? 'Alternative evidence omitted at the review limit.' : 'Alternative evidence unavailable.'));
    const rows = recorded ? saved.rows.map(({id,lesson,result,status,filled}) => {
      const retained = status ? status === 'retained' : !picks.has(id) && (filled || result === 'No relief');
      const text = picks.has(id) ? 'Selected ' + result + ' · ' + (picks.get(id) || 'Reason unavailable.')
        : (retained ? 'Retained ' : status === 'reopened' ? 'Reopened · ' : '') + result;
      return { id, lesson, retained, unchanged:status === 'open', text:retained ? text : text + evidence(id), ...(!saved.tracked && { unverified:true }) };
    }) : (run.selections || []).map(s => ({
      id:s.demandId, text:'Selected staff ID ' + clean(s.staffId) + ' · ' + (clean(s.why) || 'Reason unavailable.') + evidence(s.demandId),
    }));
    trail[run.date].push({
      revision:recorded ? saved.revision : null,
      heading:({ 'fill-only':'Fill gaps', auto:'Automatic allocation' }[run.mode] || 'Allocation run') + ' · ' +
        (recorded ? saved.actor : 'Limited evidence. Operator and revision unavailable.'),
      reference:'Run ' + clean(run.id) + (run.review ? ' · ' + clean(run.review.summary) : '') +
        ' · ' + (clean(run.review?.rules) || 'No saved rule summary in this review.'), rows,
    });
  }
  // Fetch only the headers for authorised publications. The staff log can
  // hold hundreds of explanations and is already read by the shared view.
  const records = (data.archive || []).filter(r => Object.hasOwn(trail,r.date));
  const headers = new Map();
  for (let start=0; start<records.length; start+=80) {
    const ids = records.slice(start,start+80).map(r=>r.id);
    const query = "SELECT id, json_extract(detail,'$.header') AS header, " +
      "json_extract(detail,'$.revision') AS revision, json_extract(detail,'$.release') AS released, " +
      "json_extract(detail,'$.publishedAt') AS publishedAt, " +
      "json_extract(detail,'$.staffVisible') AS staffVisible FROM roster_logs WHERE id IN (" +
      ids.map(() => '?').join(',') + ')';
    for (const row of sql.exec(query,...ids)) headers.set(row.id,row);
  }
  const previous = new Map();
  for (const record of records) {
    const {id, date, rows} = record;
    const saved = headers.get(id) || legacy(record);
    const current = new Set(rows.map(r => r.id));
    const removed = (previous.get(date) || []).filter(r => !current.has(r.id));
    previous.set(date,rows);
    trail[date].push({
      publication:true, id, publishedAt:saved.publishedAt, revision:saved.revision ?? null, heading:publicationHeading(saved.header),
      reference:'Publication ' + clean(id) + ' · ' + (saved.staffVisible == null ?
        'Original visibility unknown' : saved.staffVisible ? 'Visible at publication' : 'Hidden at publication'),
      rows:[
        ...rows.map(r => ({id:r.id, lesson:lesson(r), text:outcome(r)})),
        ...removed.map(r => ({id:r.id, lesson:lesson(r),
          text:(saved.released ? 'Released ' : 'Removed from publication · ') + outcome(r)})),
      ],
    });
  }
  for (const events of Object.values(trail)) events.sort((a,b) =>
    (a.revision ?? Infinity) - (b.revision ?? Infinity));
  return trail;
}

export function allocationView(sql, data, user, currentDecisions) {
  const current = latest(data);
  const allocationLogs = [];
  const shared = new Map();
  if (current.size)
    for (const row of sql.exec('SELECT id,detail FROM roster_logs WHERE shared=1'))
      shared.set(row.id, row.detail);
  for (const record of data.archive || []) {
    const { id, date, at, rows } = record;
    if (!visible(data, date)) continue;
    if (!shared.has(id) && current.get(date) !== record) continue;
    const { header, decisions, publishedAt, periodTimes, showIntervals, showDisposition } = shared.has(id) ? (JSON.parse(shared.get(id)) ?? {}) : legacy(record);
    const lines = ['GSiS Roster | ' + date + ' | Publication ' + id, publicationHeading(header)];
    const aligned = alignedDecisions(rows,decisions);
    // Reuse the already authorised snapshot on the full Duties screen.
    // The brief homepage and the message queue need no decision history.
    if (currentDecisions && aligned && current.get(date)===record)
      currentDecisions.set(id,{rows,decisions,header:publicationHeading(header)});
    if (!aligned) lines.push('Limited evidence. The saved reasons cannot be matched to these lessons.');
    for (const [i, row] of rows.entries()) {
      // Leave the bytes of historical exports alone. Never substitute today's bell.
      const interval=showIntervals && readInterval(periodTimes?.[row.period]);
      lines.push('', line(row,showDisposition)+(showIntervals ? ' | '+(interval || 'Time unverified') : ''), aligned ? decisions[i] : '');
    }
    allocationLogs.push({ id, date, at, ...(publishedAt && {publishedAt}), text: lines.join('\n') + '\n', file: data.allocationDrive?.[id]?.file || '' });
  }
  return { allocationLogs: allocationLogs.reverse(), allocationFolderId: data.allocationFolderId || '',
    ...(user && { allocationTrail:reviewerTrail(sql,data,user) }) };
}
