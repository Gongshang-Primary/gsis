import { Problem } from './classes.mjs';
import { reportIndex } from './suite-roster-storage.mjs';
import { view } from './suite-roster.mjs';
import { verifiedContacts } from './roster-duty-accounts.mjs';
import { arrangementLinks } from './roster-arrangement-links.mjs';

// Use the saved account, never a name from today's directory. The caller
// already sees by and editedBy. Do not disclose any additional identities.
function editorLabel(actor, user, report) {
  if (actor === user.email) return 'self';
  if (actor === report.by) return 'reporter';
  if (actor === report.editedBy) return 'editor';
  return 'private';
}

const sameLesson = (item, other) => item.lessonId === other.lessonId &&
  JSON.stringify(item.lessonDetails) === JSON.stringify(other.lessonDetails);

export function instructionReview(sql, user, request, revision) {
  if (request.expectedRole !== user.role || !['user','power','admin'].includes(user.role))
    throw new Problem('Access changed. Refresh Roster.',403);
  const {id,date,email} = request;
  const report = request.revision === revision && typeof id === 'string' &&
    view(reportIndex(sql,user).data,user).absenceCalendar?.find(r=>r.id===id && r.date===date && r.email===email);
  if (!report) throw new Problem('Refresh and reopen this report.',409);

  const items = new Map((report.plan || []).filter(i=>i.text).map(i=>[i.period,i]));
  const lessons = Array.from(items.keys(),period=>({period,original:null,current:null}));
  const tables = sql.exec(`SELECT name FROM sqlite_master WHERE type='table'
    AND name IN ('roster_instruction_versions','roster_report_receipts')`);
  if (!lessons.length || [...tables].length !== 2) return {revision,lessons};
  const source = verifiedContacts(sql).get(email);
  if (!source) return {revision,lessons};
  const linked = link => link?.source === source && link.owner === email && link.date === date;
  const links = arrangementLinks(sql,id,revision);
  const versions = new Map();
  for (const row of sql.exec(`SELECT period,revision,action,editor FROM roster_instruction_versions
    WHERE report=? AND revision<=? ORDER BY revision`,id,revision)) {
    if (!items.has(row.period) || !linked(links.get(row.period))) continue;
    // A cleared instruction ends its history, even if later words match.
    if (row.action === 'added') versions.set(row.period,{original:row,current:row});
    else if (row.action === 'revised')
      versions.set(row.period,{original:versions.get(row.period)?.original,current:row});
    else versions.delete(row.period);
  }
  // Fetch only the original and current receipts for the active instructions.
  // Verify the exact report and instruction. Retain no receipt or text in the response.
  const wanted = new Set();
  for (const {original,current} of versions.values()) {
    if (original) wanted.add(original.revision);
    wanted.add(current.revision);
  }
  if (!wanted.size) return {revision,lessons};
  const seen = new Set();
  for (const row of sql.exec(`SELECT r.revision,r.actor,h.at,r.payload FROM roster_report_receipts r
    JOIN suite_history h ON h.module='roster' AND h.revision=r.revision AND h.actor=r.actor
    WHERE r.revision IN (SELECT value FROM json_each(?)) AND h.action IN ('Report absence','Edit report')`,
    JSON.stringify([...wanted]))) {
    const receipt = JSON.parse(row.payload);
    const saved = receipt.expected?.find(r=>r.id===id && r.date===date && r.email===email);
    const [,input,before] = receipt.payload ? JSON.parse(receipt.payload) : [];
    const verified = !seen.has(row.revision) && saved && row.actor && (before
      ? before.id===id && before.date===date && before.email===email && input?.instructions && saved.editedBy===row.actor
      : input?.plan && saved.by===row.actor);
    seen.add(row.revision);
    // A later colleague review cannot establish an earlier account link.
    const then = row.revision === revision ? links : arrangementLinks(sql,id,row.revision);
    for (const lesson of lessons) {
      const item = items.get(lesson.period);
      const savedItem = saved?.plan?.find(i=>i.period===lesson.period);
      const previous = before?.plan?.find(i=>i.period===lesson.period);
      const action = previous?.text ? 'revised' : 'added';
      const changed = savedItem?.text && (!previous || savedItem.text!==previous.text || !sameLesson(savedItem,previous));
      for (const key of ['original','current']) {
        const version = versions.get(lesson.period)?.[key];
        if (version?.revision !== row.revision) continue;
        lesson[key] = verified && changed && version.action === action && version.editor === row.actor &&
          linked(then.get(lesson.period)) && sameLesson(item,savedItem) && (key === 'original' || item.text === savedItem.text)
          ? {revision:row.revision,at:row.at,editor:editorLabel(row.actor,user,report)}
          : null;
      }
    }
  }
  return {revision,lessons};
}
