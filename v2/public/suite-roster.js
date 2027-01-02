import {showSimulation} from './roster-simulation.js';
import { peerHolds,releaseDueHolds } from './roster-peer-clock.js';
import {retainedReview} from './report-review.js';
import { lessonLabel } from './roster-arrangements.js';
import { publicationLabel } from './roster-publication-label.js';
import { dailyAllocationLog,dutyAudit } from './roster-daily-log.js';
import {draftStatus} from './roster-draft-time.js';
import { physicalVenue } from './suite-roster-engine.js';
import {groupReview} from './roster-notify-groups.js';
import { periodDates } from './roster-duty-periods.js';
import { reviewDutyCoverage } from './roster-duty-coverage.js';
import { dutyLink } from './roster-link.js';
import { adHocPeriods, checkAdHoc, newAdHocContact, adHocDefault, adHocStatus } from './roster-adhoc.js';
import { openingCap } from './roster-quota.js';
import { updateChoice, dutyEditor, teamAt, openingBalances, statistics, availability, availabilityPeriods, meetingAvailability, notifySummary, classView, learn, baseline } from './roster-tools.js';
import { customNotices } from './roster-notices.js';
import { health } from './roster-health.js';
import { receiptStarts, lockStarts, clockReview } from './roster-issued-hours.js';
import { excludedFromRelief, withReliefExclusions, freezeStarted, reportedConflict, sameVisibleStartedRow } from './suite-roster-policy.js';
import { lseNotices, reportedAway } from './roster-confirm.js';
import { rosterRules } from './roster-rules.js';
import { enhanceStaffSelect } from './staff-picker.js';
import { myReleases, releaseButton } from './roster-release.js';
import { lessonCover, instructionNote, myReliefDuties, proposalPanel,
  dutyTime, dutyAuthor, publicationText, receiptText, personalTimetable, changedHours } from './roster-exchange.js';
import { timetable } from './roster-timetable.js';
import { pages, home, breadcrumb, initialPage } from './roster-home.js';
import { observeDuties } from './roster-cell-editor.js';
import { applyCell } from './roster-manual.js';
import { planner } from './roster-planner.js';
import { absenceCalendar } from './suite-absence-calendar.js';
import { downloadStapler } from './suite-stapler.js';
import { whatsappView } from './suite-whatsapp.js';
import { personalCalculation, quotaView } from './suite-quota.js';
import { annualCorrection } from './roster-opening-ui.js';
import { copyDialog } from './suite-roster-copy.js';
import { editSetting } from './suite-roster-settings.js';
import {
  setupRosterFolder,
  uploadRosterReport,
  connectDrive,
  hasDrive,
  prepareDrive,
  pickAllocationFolder,
  pickOpeningCsv,
  uploadAllocationLog,
  disconnectDrive,
} from './suite-drive.js';
import { el, button, modal } from './ui.js';
import {
  actions,
  confirmAction,
  requiredDate,
  form,
  panel,
  pick,
  today,
  plusDays,
} from './suite-calendar-ui.js';
import {
  display,
  emptyDay,
  groups,
  inspectCapacity,
  periods,
  reconcileDuties,
  requireThat,
  run,
  schedule,
} from './suite-roster-policy.js';
const id = () =>
  crypto.randomUUID?.() ??
  Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) =>
    n.toString(16).padStart(8, '0'),
  ).join('');
const pHint = 'Use 1-3,6 or 0-16 for all';
const names = (staff) => staff.map((s) => [s.id, s.name]);
const asList = (value) =>
  String(value)
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
function download(r,filename) {
  const url = URL.createObjectURL(new Blob([r.text], { type: 'text/plain;charset=utf-8' }));
  const a = el('a');
  a.href = url;
  a.download = filename || 'Auto relief ' + r.date + ' ' + r.id + '.txt';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
const fields = {
  staff: [
    ['name', 'TTb Name'],
    ['group', 'Group', groups],
    ['available', 'Available periods', 'text', { placeholder: pHint }],
    ['quota', 'Weekly R left before today', 'number', { min: 0, max: 100, step: 0.5 }],
    ['baseline', 'Has baseline timetable', 'checkbox'],
    ['given', 'Annual R given before today', 'number', { min: 0, step: 0.5 }],
    ['entitlement', 'Annual R entitlement', 'number', { min: 0, step: 0.5 }],
    ['annual', 'Annual utilisation %', 'number', { min: 0, step: 'any' }],
  ],
  lessons: [
    ['periods', 'Periods', 'text', { placeholder: pHint }],
    ['className', 'Class / TG'],
    ['subject', 'Subject'],
    ['venue', 'Venue'],
    ['teachers', 'TTb Names'],
    ['suspended', 'Suspended', 'checkbox'],
    ['groupOnly', 'Teaching group only', 'checkbox'],
  ],
  absences: [
    ['staff', 'Teacher'],
    ['periods', 'Periods', 'text', { placeholder: pHint }],
    ['note', 'Operational note'],
  ],
};
export function mount(root, ctx) {
  let dailyOfficers = false;
  const params = new URLSearchParams(location.search);
  const requestedDate = params.get('date');
  const validDate =
    /^20\d\d-\d\d-\d\d$/.test(requestedDate) &&
    Number.isFinite(Date.parse(requestedDate)) &&
    new Date(requestedDate).toISOString().slice(0, 10) === requestedDate;
  const offline = ctx.offline === true;
  const admin = ctx.user.role === 'admin',
    power = ctx.user.role === 'power';
  const coverState = {};
  let date = offline ? ctx.offlineDate : validDate ? requestedDate : today(),
    tab = offline ? 'Relief' : initialPage(location, ctx, date, coverState),
    version = '';
  if (!offline && !document.querySelector('link[data-roster]')) {
    const css = el('link');
    css.rel = 'stylesheet';
    css.href = new URL('./suite-roster.css', import.meta.url);
    css.dataset.roster = '';
    const plannerStyle = css.cloneNode();
    plannerStyle.href = new URL('./roster-planner.css', import.meta.url);
    document.head.append(css, plannerStyle);
  }
  const plannerState = {};
  const statisticsState = {};
  let meetingMode=true;
  let ui = panel(root, ctx.user.email);
  const data = () => {
    const { absenceCalendar: ignored, ...roster } = ctx.data;
    const copy=structuredClone({ days: {}, published: {}, runs: [], ...roster });
    const now=Date.now();
    for (const [key,day] of Object.entries(copy.days))
      if (day.peerReservations?.length) copy.days[key]=releaseDueHolds(day,now);
    return copy;
  };
  const dayAt = () =>
    structuredClone(
      (ctx.data.days?.[date] && releaseDueHolds(ctx.data.days[date],Date.now())) || {
        ...emptyDay(date),
        ...(ctx.data.recess ? { recess: ctx.data.recess } : {}),
        ...(ctx.data.policy ? { policy: ctx.data.policy } : {}),
      },
    );
  const canPublish = (d = date) => admin || !!ctx.data.onDuty?.[d]?.includes(ctx.user.email);
  const requestPayload = () =>
    canPublish()
      ? data()
      : {
          requests: structuredClone(
            (ctx.data.requests || []).filter((r) => r.by === ctx.user.email),
          ),
        };
  const visible = () => ctx.data.visibility?.[date] === true;
  const outstanding = () => {
    const current = new Map();
    for (const record of ctx.data.archive || [])
      if (ctx.data.visibility?.[record.date]) current.set(record.date, record);
    return [...current.values()].filter((record) => !ctx.data.schoolDrive?.[record.id]);
  };
  let syncing = false,
    destroyed = false,
    retry,
    attempt = 0;
  const email = ctx.user.email;
  const pending = () => (ctx.allocationLogs || []).filter((log) => !log.file);
  async function sync() {
    if (!admin || syncing || destroyed || !hasDrive(email)) return;
    clearTimeout(retry);
    syncing = true;
    try {
      if (ctx.allocationFolderId && ctx.rosterStaffGroup?.trim()) {
        for (const date of new Set(pending().map(log=>log.date))) {
          if (destroyed || !hasDrive(email)) break;
          ctx.status('Checking the daily allocation log for '+date+' in the Shared Drive…');
          await uploadAllocationLog(ctx,date,()=>!destroyed);
          // A recovered reservation may end before a more recent release.
          if (!destroyed && pending().some(log=>log.date===date))
            await uploadAllocationLog(ctx,date,()=>!destroyed);
        }
      }
      if (ctx.data.folderId)
        for (const record of outstanding()) {
          if (destroyed || !hasDrive(email) || !ctx.data.visibility?.[record.date]) break;
          ctx.status('Uploading published relief for ' + record.date + ' to the school folder…');
          const result = await uploadRosterReport({
            record,
            folderId: ctx.data.folderId,
          });
          if (destroyed) break;
          const next = data();
          (next.schoolDrive ??= {})[record.id] = {
            file: result.id,
            by: email,
            at: new Date().toISOString(),
          };
          await ctx.save(next);
        }
      attempt = 0;
      if (!destroyed) {
        render();
        ctx.status(
          !ctx.rosterStaffGroup?.trim() ? 'Daily logs are local only. Configure a staff reader group.' :
          !ctx.allocationFolderId ? 'Choose the Shared Drive folder for allocation logs.' :
            pending().length ? pending().length + ' reports pending' : 'Published allocation logs are up to date.',
        );
      }
    } catch (error) {
      if (!destroyed) {
        ctx.status(error.message + ' ' + pending().length + ' logs pending. Retry under Allocation log.');
        if (
          hasDrive(email) &&
          attempt < 3 &&
          (error instanceof TypeError || error.name === 'TimeoutError' || error.status === 429 || error.status >= 500)
        ) {
          retry = setTimeout(
            sync,
            [60000, 300000, 900000][attempt++] + Math.floor(Math.random() * 5000),
          );
        }
      }
    } finally {
      syncing = false;
    }
  }
  function connect() {
    const m = modal('Connect school Drive');
    m.add(el('p', 'Published allocation logs include teacher names, selection criteria and manual changes. ' +
      'With a staff reader group, pending logs upload by roster date while this administrator tab is connected. ' +
      'Hiding a roster later does not remove files already shared. Draft reports stay in Roster.'));
    m.submit('Connect and upload', async () => {
      await connectDrive(ctx.googleClientId, email);
      render();
      await sync();
    });
    m.show();
  }
  function link(label, href) {
    const a = el('a', label);
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    return a;
  }
  function driveControls() {
    const current = ctx.allocationFolderId;
    const shared = current ? [link('Open Shared Drive folder', 'https://drive.google.com/drive/folders/' + current)] : [];
    if (!admin) return shared;
    const config = !ctx.googleClientId ? 'Google sign in is not configured.' :
      !ctx.googlePickerApiKey || !/^\d+-/.test(ctx.googleClientId) ? 'Configure Google Picker before choosing a Shared Drive folder.' :
      ctx.rosterStaffGroup && !/^[-._a-z0-9]+@gsps\.edu\.sg$/i.test(ctx.rosterStaffGroup.trim())
        ? 'Check the configured staff group address.' : '';
    if (config) shared.push(el('span', config, 'hint'));
    shared.push(el('span', ctx.rosterStaffGroup
      ? 'Allocation logs require the configured staff group as reader.'
      : 'Daily uploads are off. Configure a verified staff reader group. You can still download a daily log.', 'hint'));
    if (!ctx.googleClientId) return shared;
    if (!hasDrive(email)) return [...shared, button('Connect Drive', connect)];
    const folder = el('a', 'Open school folder');
    if (ctx.data.folderId) {
      folder.href = 'https://drive.google.com/drive/folders/' + ctx.data.folderId;
      folder.target = '_blank';
      folder.rel = 'noopener noreferrer';
    }
    return [
      ...shared,
      ...(!config && ctx.rosterStaffGroup?.trim() ? [button(current ? 'Verify Shared Drive folder' : 'Choose Shared Drive folder', () =>
        confirmAction(
          'Allocation logs',
          current
            ? 'Select the same folder to grant this account access to upload pending logs.'
            : 'Choose a staff readable folder in a Shared Drive. This destination is permanent. ' +
              'Daily files include the visible publications for each pending date. Do not select a personal folder.',
          'Choose folder',
          async () => {
            const selected = await pickAllocationFolder(ctx);
            if (current && current !== selected) throw Error('Select the configured Shared Drive folder.');
            if (!current) await ctx.save({ ...data(), allocationFolderId: selected });
            render();
            await sync();
          },
        ),
      )] : []),
      ctx.data.folderId
        ? folder
        : button('Set up published relief folder', () =>
            confirmAction(
              'Set up school folder',
              'Only published visible relief will be shared with the school. Exports remain accessible if you later hide the roster. Allocation logs use a separate Shared Drive folder.',
              'Set up school folder',
              async () => {
                const next = data();
                next.folderId = await setupRosterFolder(ctx.adminEmails);
                await ctx.save(next);
                render();
                await sync();
              },
            ),
          ),
      button('Retry pending', sync),
      button('Disconnect Drive', () => {
        clearTimeout(retry);
        disconnectDrive();
        render();
      }),
    ];
  }
  function withReports(day) {
    if (offline) return day;
    const away = reportedAway(day, ctx.data.absenceCalendar, ctx.absenceContacts, ctx.periodStarts);
    return withReliefExclusions(away.length ? { ...day, reportedAway: away } : day,
      {blocked:new Set(ctx.reliefExclusions),datedOnly:new Set(ctx.datedReliefOnly),identityHolds:ctx.reliefIdentityHolds,defaults:ctx.reliefDefaults?.[day.date]});
  }
  async function save(day, report, publication, defaults = false, clear, choice, adHocReview) {
    if (!offline && (day.reportedAway || day.reliefExclusions || day.reliefDefaults)) {
      const { reportedAway, reliefExclusions, reliefDefaults, ...clean } = day;
      day = clean;
    }
    const current = withReports(day);
    const old = ctx.data.days?.[day.date];
    // A late report cannot erase an accepted commitment. Allow other edits
    // while it is reviewed. Do not assign or publish conflicting cover.
    const blocked=current.reportedAway?.length || current.reliefExclusions?.length || current.reliefDefaults ||
      current.staff.some(p=>p.active===false || !p.available);
    const prior = old && blocked &&
      new Map(schedule(old).assignments.map(a => [a.demandId, a]));
    const scheduled = schedule(current);
    if (publication) requireThat(!scheduled.demands.some(d => d.reviewVenue),
      'Release earlier shared cover with an unclear venue in Assign Relief before publishing.');
    const previousRows = ctx.data.visibility?.[day.date] === true && ctx.data.published?.[day.date];
    const releaseRows = publication && blocked ? display(current, scheduled) : [];
    for (const a of scheduled.assignments) {
      const excluded=excludedFromRelief(current,a.staffId,a.period);
      if (!excluded && !reportedConflict(current, a.staffId, a.period)) continue;
      const saved = prior?.get(a.demandId);
      const carried = publication && sameVisibleStartedRow(day.date,
        releaseRows.find(r => r.id === a.demandId), previousRows, receiptStarts(day.date, ctx.periodStarts, ctx.issuedClock));
      requireThat((!publication || carried) && saved?.staffId === a.staffId && saved.period === a.period,
        excluded ? 'This teacher is not eligible for relief. Check P'+a.period+' before publishing.' :
        'This teacher reported an absence in P' + a.period + '. Choose another teacher before publishing.');
    }
    const next = data();
    next.days[day.date] = releaseDueHolds(day,Date.now());
    if (clear && !offline) next.overrideClear = clear;
    if (defaults) next.policy = structuredClone(day.policy);
    if (report) next.runs.push(report);
    if (publication) {
      const rows = display(day);
      next.published[day.date] = rows;
      (next.visibility ??= {})[day.date] = true;
      (next.archive ??= []).push({
        id: publication.id,
        noticeMode: publication.noticeMode,
        date: day.date,
        at: new Date().toISOString(),
        rows,
      });
    }
    const openingReason=admin && !offline ? await annualCorrection(old,day) : undefined;
    // An Apply R review is tied to two revisions. Never rebase it as a
    // manual assignment if another editor saves during the review.
    const receipt=await ctx.save(next,choice?.quotaReview ? undefined : choice,
      publication ? {date:day.date,id:publication.id} : undefined,openingReason,choice?.quotaReview,adHocReview);
    render();
    if (offline && report) ctx.status('Relief calculated. Download the text report from Runs.');
    else if (report || publication) {
      if (publication && admin && hasDrive(email)) await sync();
      else if (report) ctx.status('Relief saved. See Allocation log for the text report.');
    }
    return receipt;
  }
  async function saveOpening(day,command) {
    if (!command || offline) return save(day);
    requireThat(admin && day.date===date,'Review opening balances for the selected date.');
    const saved=await ctx.save({openingBalance:command});
    render();
    if (saved?.openingReceipt)
      ctx.status(saved.warning || 'Opening balances saved · Revision '+saved.openingReceipt.revision);
  }
  function editRows(kind, adhoc = false) {
    const day = dayAt(), revision = ctx.revision;
    const regular=kind==='staff' && !offline && !adhoc;
    const defaults=new Map(ctx.reliefDefaults?.[day.date]?.map(row=>[row.id,row]));
    const closed = adhoc && !offline && day.date < today();
    const checkDay = (next, before, after) => {
      requireThat(next.date === day.date, 'Roster date changed. Refresh and check the date.');
      checkAdHoc(ctx, next, before, after, revision);
    };
    const people = [['', 'Choose teacher…'], ...names(day.staff)];
    const asName = (id) => day.staff.find((s) => s.id === id)?.name || '';
    const selected = fields[kind]
      .filter(([k]) => admin || offline || !['given', 'entitlement', 'annual'].includes(k))
      .filter(([k]) => !regular || k!=='available')
      .filter(([k]) => !adhoc || ['name', 'available'].includes(k))
      .map((f) => (f[0] === 'staff' ? [f[0], f[1], people] : f));
    const projection = (r) => ({
      ...r,
      ...(kind === 'staff'
        ? {
            baseline: r.group === 'Daily ad hoc' || r.baseline === false ? 'No' : 'Yes',
          }
        : {}),
      ...(kind === 'absences' ? { staff: asName(r.staff) } : {}),
      ...(kind === 'lessons'
        ? {
            teachers: r.teachers.map(asName).join(', '),
            suspended: r.suspended ? 'Yes' : 'No',
            groupOnly: r.groupOnly ? 'Yes' : 'No',
          }
        : {}),
    });
    const resolve = (n) => {
      const who = day.staff.find(
        (t) => t.name.trim().toLowerCase() === String(n).trim().toLowerCase(),
      );
      requireThat(who, 'Unknown teacher ' + n + '. Update Staff first.');
      return who.id;
    };
    const decode = (r, excel = false) => {
      if (adhoc)
        Object.assign(r, {
          group: 'Daily ad hoc',
          quota: '',
          annual: '',
          baseline: false,
        });
      if (kind === 'staff' && !adhoc) {
        if (excel) {
          requireThat(/^(yes|no|true|false|)$/i.test(r.baseline), 'Baseline accepts Yes or No.');
          r.baseline = !/^(no|false)$/i.test(r.baseline);
        }
        if (r.group === 'Daily ad hoc') r.baseline = false;
      }
      if (kind === 'lessons') {
        r.teachers = asList(r.teachers).map(resolve);
        if (excel) {
          requireThat(/^(yes|no|true|false|)$/i.test(r.suspended), 'Suspended accepts Yes or No.');
          r.suspended = /^(yes|true)$/i.test(r.suspended);
          requireThat(/^(yes|no|true|false|)$/i.test(r.groupOnly), 'Teaching group only accepts Yes or No.');
          r.groupOnly = /^(yes|true)$/i.test(r.groupOnly);
        }
        if (!r.groupOnly) delete r.groupOnly;
      } else if (kind === 'absences' && excel) r.staff = resolve(r.staff);
      return r;
    };
    function open(row) {
      const init = row
        ? projection(row)
        : {
            available: adhoc ? adHocDefault(ctx.periodStarts) : '1-16',
            periods: kind === 'absences' ? '0-16' : '',
            group: 'EO',
          };
      if (row && kind === 'absences') init.staff = row.staff;
      if (kind === 'staff')
        init.baseline = row?.baseline !== false && row?.group !== 'Daily ad hoc';
      if (kind === 'lessons') {
        init.suspended = row?.suspended || false;
        init.groupOnly = row?.groupOnly || false;
      }
      const inputs = form(
        (row ? 'Edit ' : 'Add ') +
          (adhoc
            ? 'ad hoc relief teacher'
            : { absences: 'absence', lessons: 'lesson', staff: 'teacher' }[kind]),
        selected,
        init,
        async (values) => {
          const next = dayAt();
          const rec = decode({ ...row, id: row?.id || id(), ...values });
          if (regular) rec.available=row?.available ?? '';
          else if (kind==='staff' && rec.available!==row?.available) delete rec.approvedFor;
          if (adhoc) checkDay(next,row,rec);
          next[kind] = row
            ? next[kind].map((x) => (x.id === row.id ? rec : x))
            : [...next[kind], rec];
          await save(next);
        },
      );
      if (adhoc) {
        adHocPeriods(inputs.available,ctx.periodStarts);
        if (!offline) {
          const linked=row && (ctx.adHocContacts?.some(p=>p.id===row.id) || ctx.datedReliefOnly?.includes(row.id) ||
            ctx.reliefIdentityHolds?.[day.date]?.includes(row.id));
          inputs.name.readOnly=!!linked;
          inputs.name.parentElement.after(el('small',linked
            ? 'Edit the linked name in Contacts.'
            : 'This entry applies only to this date. Use Add from Contacts for a private duties link.'));
        }
      }
      if (!offline && row && kind === 'absences') {
        inputs.staff.disabled = true;
        inputs.periods.after(
          el('small', 'Add periods here. Use Shorten or cancel to remove periods.'),
        );
      }
      if (inputs.staff && !inputs.staff.disabled) enhanceStaffSelect(inputs.staff);
      if (inputs.group) {
        inputs.group.onchange = () => {
          const hide = inputs.group.value === 'Daily ad hoc';
          if (hide) inputs.baseline.checked = false;
          for (const k of ['quota', 'baseline', 'given', 'entitlement', 'annual'])
            if (inputs[k]) inputs[k].disabled = hide;
        };
        inputs.group.onchange();
      }
      if (inputs.teachers) {
        inputs.teachers.placeholder = 'Comma separated TTb names';
        const list = pick('Add teacher', [['', 'Add teacher…'], ...people.slice(1)], '', (v) => {
          if (v)
            inputs.teachers.value = [
              ...new Set([...asList(inputs.teachers.value), asName(v)]),
            ].join(', ');
          list.value = '';
        });
        inputs.teachers.after(list);
        enhanceStaffSelect(list);
      }
    }
    const cols = selected.map(([k, label]) => regular && k==='quota' ?
      [k,label,r=>el('span',defaults.get(r.id)?.reviewR ? (r.quota || 'Unknown')+' · Review R' : r.quota)] :
      [k, label]);
    cols.push([
      'actions',
      'Actions',
      (r) => closed ? adHocStatus(ctx,date,r) :
        actions(
          !offline && adhoc && adHocStatus(ctx,date,r),
          button('Edit', () => open(day[kind].find((x) => x.id === r.id))),
          !offline && adhoc && canPublish() && dutyLink(ctx,date,r),
          !offline && kind === 'absences'
            ? releaseButton(ctx, date, r.id, render)
            : button('Delete', () =>
                confirmAction(
                  'Delete row',
                  adhoc ? 'Remove ' + r.name + ' from ' + day.date + ' only? Assigned duties must be reviewed first.'
                    : 'Remove this record from ' + date + '?',
                  'Delete',
                  async () => {
                    const next = dayAt();
                    if (adhoc) checkDay(next,r,null);
                    next[kind] = next[kind].filter((x) => x.id !== r.id);
                    await save(next);
                  },
                ),
              ),
        ),
    ]);
    function imported(matrix) {
      const next = dayAt();
      const seen = new Set();
      for (const values of matrix) {
        const model = decode(
          Object.fromEntries(selected.map(([k], i) => [k, String(values[i] ?? '').trim()])),
          true,
        );
        const existing = next[kind].find((x) => {
          if (kind === 'staff') return x.name.toLowerCase() === model.name.toLowerCase();
          if (kind === 'lessons')
            return (
              x.className === model.className && x.groupOnly === model.groupOnly &&
              x.periods === model.periods &&
              x.subject === model.subject &&
              x.venue === model.venue &&
              x.teachers.join() === model.teachers.join()
            );
          return x.staff === model.staff && x.periods === model.periods;
        });
        if (adhoc && existing && existing.group !== 'Daily ad hoc')
          throw Error('Already listed under Staff. Change the group there first.');
        const record = { ...model, id: existing?.id || id() };
        if (adhoc) {
          requireThat(!seen.has(record.id), 'List each ad hoc teacher only once.');
          seen.add(record.id);
          checkDay(next,existing,record);
        }
        if (regular) {
          // The regular workbook does not edit old period fields or activate a helper.
          if (!existing) record.available='';
        } else if (existing && kind==='staff' && model.available!==existing.available) delete existing.approvedFor;
        if (existing) Object.assign(existing, record);
        else next[kind].push(record);
      }
      schedule(next);
      return next;
    }
    ui.render(
      tab === 'Lessons' ? 'Timetable' : tab,
      day[kind].filter((t) => !adhoc || t.group === 'Daily ad hoc').map(projection),
      cols,
      closed ? {} : {
        validate: (m) => {
          imported(m);
        },
        onImport: (m) => save(imported(m)),
        maxRows: kind === 'lessons' ? 5000 : 512,
        applyLabel: 'Save import',
        previewText:
          'Match staff by name. Update matching lessons and absences, append new rows. Check the date before saving.',
      },
    );
    if (closed) {
      ui.tools.append(el('span','Past date · ad hoc entries are read only. Private duties links have expired.','hint'));
      return;
    }
    if (adhoc && !offline && canPublish()) {
      async function chooseContact(add) {
        const current=()=>day.date===date && revision===ctx.revision && !destroyed && canPublish(day.date);
        try {
          const directory=ctx.adHocContact ? await ctx.adHocContact({operation:'choices',date:day.date,revision}) : null;
          if (!current()) return;
          if (!add) return engage('',directory);
          newAdHocContact(ctx,day,(id,row,chosen)=>{
            if (!current()) return ctx.status('Roster changed. Refresh and select the existing Contact again.');
            if (row) open(row);
            else engage(id,chosen);
          },directory);
        } catch (error) {
          if (current()) ctx.status(error.message);
        }
      }
      function engage(contact='',directory) {
        const available = (directory?.people || ctx.adHocContacts || []).filter(
          person => !day.staff.some(p => p.id === person.id),
        );
        if (!available.length)
          return ctx.status('No more Contacts with a unique mobile are available.');
        const inputs = form(
          'Engage ad hoc relief · ' + day.date,
          [
            ['contact', 'Contact', [['', 'Choose a contact…'], ...names(available)]],
            ['available', 'Available periods', 'text', { placeholder: pHint }],
          ],
          { contact, available:adHocDefault(ctx.periodStarts) },
          async (values) => {
            const person = available.find(p => p.id === values.contact);
            requireThat(person, 'Select a contact.');
            if (!directory) requireThat(ctx.adHocContacts?.some(p=>p.id===person.id && p.name===person.name),
              'Contacts changed. Refresh and select the teacher again.');
            const next = dayAt();
            const record=decode({id:person.id,name:person.name,available:values.available});
            checkDay(next,null,record);
            next.staff.push(record);
            const review=directory && {date:day.date,id:person.id,source:directory.source,edition:directory.edition};
            await save(next,undefined,undefined,false,undefined,undefined,review);
          },
          'Add to this date',
        );
        const employment=el('small');
        inputs.contact.parentElement.after(employment);
        const describe=()=>{
          const person=ctx.quotaInputs?.staff?.find(p=>p.id===inputs.contact.value);
          const selected=available.find(p=>p.id===inputs.contact.value);
          employment.textContent=selected?.status==='Inactive'
            ? 'Inactive Contact · Activate only for the selected periods on '+day.date+'. The directory record stays inactive.'
            : inputs.contact.value ? 'Deploy employment · '+(person?.employment || 'Not recorded') : '';
        };
        inputs.contact.addEventListener('change',describe);
        describe();
        enhanceStaffSelect(inputs.contact);
        adHocPeriods(inputs.available,ctx.periodStarts);
      }
      ui.tools.append(
        button('Add from Contacts', () => chooseContact(false), 'primary'),
        button('Add new contact', () => chooseContact(true)),
      );
    }
    ui.tools.append(button('Add row', () => open(), adhoc && !offline ? '' : 'primary'));
    if (!offline && kind === 'staff' && !adhoc)
      ui.tools.append(
        button('Add from Deploy', () =>
          confirmAction(
            'Add teachers',
            'Include new published names. Set availability and weekly R before allocation.',
            'Add teachers',
            async () => {
              for (const t of ctx.staff || [])
                if (
                  !day.staff.some(
                    (p) => p.id === t.id || p.name.toLowerCase() === t.ttbName.toLowerCase(),
                  )
                )
                  day.staff.push({
                    id: t.id,
                    name: t.ttbName,
                    group: groups.includes(t.group) ? t.group : 'EO',
                    ...openingCap(t),
                    available: '',
                    quota: '',
                    annual: '',
                  });
              await save(day);
            },
          ),
        ),
      );
  }
  function request() {
    form(
      'Request relief · ' + date,
      [
        ['periods', 'Periods', 'text', { placeholder: pHint }],
        ['note', 'Operational note (optional)', 'area', { maxLength: 120 }],
      ],
      { periods: '0-16' },
      async (values) => {
        periods(values.periods, false);
        const next = requestPayload();
        (next.requests ??= []).push({
          id: id(),
          date,
          by: email,
          at: new Date().toISOString(),
          ...values,
          status: 'pending',
        });
        await ctx.save(next);
        tab = 'Requests';
        render();
      },
      'Submit request',
    );
  }
  function requests() {
    const viewer = !canPublish();
    const list = (ctx.data.requests || []).filter(
      (r) => r.date === date && (!viewer || r.by === email),
    );
    async function change(r, status) {
      const next = requestPayload();
      next.requests.find((item) => item.id === r.id).status = status;
      await ctx.save(next);
      render();
    }
    ui.tools.append(button('Request relief', request, 'primary'));
    ui.render(tab, list, [
      ['by', 'Requested by'],
      ['periods', 'Periods'],
      ['note', 'Operational note'],
      ['status', 'Status'],
      [
        'actions',
        'Actions',
        (r) => {
          if (r.status !== 'pending') return '';
          const act = (label, status, message) =>
            button(label, () => confirmAction(label, message, label, () => change(r, status)));
          const controls = [];
          if (!viewer && canPublish()) {
            controls.push(
              act(
                'Approve',
                'approved',
                'Approve this request? Enter cover separately under Relief periods.',
              ),
              act('Decline', 'declined', 'Decline this request?'),
            );
          }
          if (r.by === email) controls.push(act('Withdraw', 'withdrawn', 'Withdraw this request?'));
          return actions(...controls);
        },
      ],
    ]);
    ctx.status(
      list.filter((r) => r.status === 'pending').length +
        ' pending · ' +
        date +
        (viewer ? '' : ' · Enter cover under Relief periods.'),
    );
  }
  // Keep the selected day and any unfinished form intact across Singapore midnight.
  const openedOn = today();
  const dayNotice = el('p', null, 'ops-warning roster-date-notice');
  dayNotice.setAttribute('role', 'status');
  dayNotice.hidden = true;
  let midnight,updateDutyDay,updateRequests;
  function watchRequests(update) {
    updateRequests=update;
    checkDay();
  }
  function checkDay() {
    clearTimeout(midnight);
    if (destroyed || document.hidden) return;
    const now = today();
    const warning = now !== openedOn && date !== now
      ? 'Today in Singapore is ' + now + '. Roster is still showing ' + date + '. Check the date before continuing.'
      : '';
    if (dayNotice.textContent !== warning) dayNotice.textContent = warning;
    dayNotice.hidden = !warning;
    const when = root.querySelector('.roster-duty-date');
    const label = date === now ? 'today' : 'on this date';
    if (when && when.textContent !== label) when.textContent = label;
    const next = Math.min(Date.parse(now + 'T00:00:00+08:00') + 86400000, updateRequests?.() ?? Infinity);
    midnight = setTimeout(checkDay, Math.max(1, next - Date.now()));
    updateDutyDay?.(now);
  }
  let warningTimer, warningCache;
  function rosterWarnings() {
    clearTimeout(warningTimer);
    if (offline || tab==='Simulation' || !(admin || power || canPublish(today()))) {
      warningCache = undefined;
      return;
    }
    if (ctx.rosterSummary?.[date]?.missingDuty) {
      const missing = el('div', null, 'ops-warning');
      missing.append(el('strong', 'No SMC scheduled for ' + date + '. '));
      if ((admin || power) && tab !== 'Duty roster') missing.append(button('Assign SMC', () => go('Duty roster')));
      ui.tools.before(missing);
    }
    if (!ctx.rosterSummary?.[today()] || !ctx.whatsapp) return;
    const alert = el('div', null, 'ops-warning');
    alert.setAttribute('role', 'status');
    alert.hidden = true;
    ui.tools.before(alert);
    const published = ctx.rosterSummary[today()].published;
    // A report burst can redraw this screen many times per minute. Share the
    // in-flight read and keep the poll deadline independent of those redraws.
    if (warningCache?.date !== today() || warningCache.published !== published)
      warningCache = {date:today(),published,next:published ? 0 : Date.now()+60000};
    const cache = warningCache;
    async function refreshWarnings() {
      if (!alert.isConnected || destroyed) return;
      try {
        if (document.hidden) {
          warningTimer = setTimeout(refreshWarnings, 60000);
          return;
        }
        if (!cache.loading && Date.now() >= cache.next) {
          cache.next = Date.now() + 60000;
          cache.result = null;
          cache.loading = Promise.resolve(ctx.whatsapp('rosterWarnings'))
            .then(result => { cache.result = result; })
            .finally(() => { cache.loading = null; });
        }
        if (cache.loading) await cache.loading;
        if (!alert.isConnected || destroyed) return;
        const pending = cache.result?.date === today() ? cache.result.pending : [];
        alert.hidden = !pending.length;
        alert.replaceChildren();
        if (pending.length) {
          alert.append(el('strong', 'Relief awaiting acknowledgement · ' + cache.result.date));
          for (const item of pending)
            alert.append(
              el('p', item.name + ' · P' + item.period + ' in ' + item.minutes + ' min'),
            );
        }
      } catch (error) {
        alert.replaceChildren();
        alert.hidden = true;
        if ([401, 403].includes(error.status)) return;
      }
      if (alert.isConnected && !destroyed)
        warningTimer = setTimeout(refreshWarnings, Math.max(1000, cache.next - Date.now()));
    }
    refreshWarnings();
  }
  function noticeFor(day) {
    const link=new URLSearchParams(location.search);
    return day===link.get('date') && link.get('publication');
  }
  function personalDuties(day, host = ui.tools, reviewLabel) {
    const duty = ctx.waDuties?.[day];
    if (!duty?.publication || typeof ctx.whatsapp !== 'function') return;
    const { publication, acknowledged, periods: assignments = [] } = duty;
    const owner=ctx.user.email, role=ctx.user.role;
    const stillVisible=()=>!destroyed && ctx.user.email===owner && ctx.user.role===role &&
      ctx.waDuties?.[day]?.publication===publication;
    const legacyWarning = 'Older roster. The original account was not recorded. Check with the duty officer if this assignment is unfamiliar.';
    if (duty.legacyAccount && !reviewLabel) host.append(el('small',legacyWarning,'hint'));
    const hoursChanged = day >= today() && changedHours(duty,ctx.periodStarts);
    const timingWarning = 'Published hours differ from current bell times. Confirm with the duty officer.';
    if (hoursChanged && !reviewLabel) host.append(el('p',timingWarning,'ops-warning'));
    if (!reviewLabel && acknowledged && duty.acknowledgedAt < duty.publishedAt)
      host.append(el('p','Earlier receipt carried forward. Check the latest times and instructions.','hint'));
    const notice=noticeFor(day);
    const oldLink=notice && notice!==publication;
    host.append(
      button(
        reviewLabel || (duty.timetableChanged ? (acknowledged ? 'Timetable update · Acknowledged' : 'Review timetable update')
          : acknowledged ? 'My duties · Acknowledged' : 'Acknowledge my duties'),
        () => {
          if (!stillVisible()) return ctx.status('Refresh and review your current duties.');
          const dialog = modal((duty.timetableChanged?'Published timetable and relief · ':'My published relief · ') + day,!!duty.timetableChanged);
          let verified=!duty.timetableChanged,submit;
          const timetable=duty.timetableChanged && el('div',null,'duty-release-grid');
          const source = el('p', publicationText(duty));
          source.style.overflowWrap = 'anywhere';
          dialog.add(source);
          if (duty.legacyAccount) dialog.add(el('p',legacyWarning,'hint'));
          if (hoursChanged) dialog.add(el('p',timingWarning,'ops-warning'));
          if (oldLink)
            dialog.add(
              el(
                'strong',
                'This message links to an earlier roster. Review the latest duties below.',
              ),
            );
          const list = el('ul');
          for (const row of assignments) {
            const item = el(
              'li',
              ['P' + row.period, lessonLabel(row), row.subject, row.venue || 'Venue not recorded'].filter(Boolean).join(' · '),
            );
            item.append(el('br'), dutyTime(row.period,duty,ctx.periodStarts), ' · Assigned by · ' + dutyAuthor(row));
            if (row.instruction) item.append(instructionNote(row));
            list.append(item);
          }
          if (assignments.length) dialog.add(list);
          if (timetable) dialog.add(timetable);
          else if (ctx.teacherPattern) {
            const view = button('View timetable', () => {
              const panel = el('div');
              view.replaceWith(panel);
              personalTimetable(panel, ctx, day, publication);
            });
            dialog.add(view);
          }
          if (acknowledged) dialog.add(el('p', receiptText(duty)));
          else {
            dialog.add(el('p', duty.timetableChanged?'Confirm you have read this timetable and any relief duties.':
              'Confirm you have read the published duties for this date.'));
            submit=dialog.submit('Acknowledge', async () => {
              if (!verified) throw Error('Review the released timetable before acknowledging.');
              if (!stillVisible()) throw Error('The roster changed. Review your current duties.');
              const result = await ctx.whatsapp('ack', {
                date: day,
                publication,
              });
              if (!result?.acknowledged || (result.publication && result.publication !== publication))
                throw Error('Acknowledgement was not saved. Refresh and try again.');
              const current = ctx.waDuties?.[day];
              if (!stillVisible()) throw Error('The roster changed. Review your current duties.');
              ctx.waDuties[day] = { ...current, acknowledged: true, acknowledgedAt: result.acknowledgedAt };
              if (!destroyed) {
                render();
                ctx.status((duty.timetableChanged?'Update acknowledged for ':'Relief acknowledged for ') + day + '.');
              }
            });
            submit.disabled=!verified;
          }
          dialog.show();
          if (timetable) personalTimetable(timetable,ctx,day,publication,false,()=>{
            if (!stillVisible()) return;
            verified=true;
            if (submit) submit.disabled=false;
          });
        },
        acknowledged ? '' : 'primary',
      ),
    );
  }
  function publishRelief(day) {
    const target = day.date;
    const check = () => requireThat(
      !destroyed && date === target && canPublish(target) && JSON.stringify(day) === JSON.stringify(dayAt()),
      'This day changed. Refresh and review relief again.',
    );
    const dialog = modal('Publish relief');
    const choices = [
      ['changed', 'Changed duties and cancellations'],
      ['all', 'All eligible teachers'],
      ['quiet', 'Quiet · no release notices'],
    ];
    const hint = el('p', '', 'hint');
    const describe = mode => {
      hint.textContent = {
        changed:'Compare with the last roster staff could see. Include teachers who lost all cover.',
        all:'Include unchanged duties with no notice recorded. Review resends individually in Daily Notify.',
        quiet:'Staff can see the roster. Bell changes alone pause reminders for those periods until you review the messages in Daily Notify. Other alerts keep their settings.',
      }[mode];
    };
    const label = el('label', 'WhatsApp for this publication');
    const audience = pick(label.textContent, choices, target < today() ? 'quiet' : 'changed', describe);
    describe(audience.value);
    label.append(audience);
    dialog.add(el('strong', target),label,hint);
    if (day.staplerDate===target) dialog.add(el('p',target===today()
      ? 'Check the morning timetable changes and relief together. Review each recipient and any exclusions.'
      : 'Review timetable notices on the duty date. Earlier relief notices are separate.','hint'));
    dialog.submit('Review publication', async () => {
      check();
      const mode = audience.value;
      const {release,messages,skipped} = mode === 'quiet'
        ? {release:{id:id(),noticeMode:mode},messages:[],skipped:[]}
        : await ctx.whatsapp('publicationPreview',{date:target,mode});
      check();
      requireThat(release?.noticeMode === mode && release.id && mode === audience.value,
        'Your choice changed. Review the publication again.');
      const review = modal('Review publication', true);
      const count = messages.length;
      review.add(
        el('strong',target + ' · ' + audience.selectedOptions[0].text),
        el('p','Staff will see relief assignments and the allocation log, including editor names and reasons. Applied STAPLER timetables remain visible even when relief is hidden. Shared files remain accessible.'),
        el('strong', count ? count + (count === 1 ? ' WhatsApp message' : ' WhatsApp messages') : 'No WhatsApp notices for this release.'),
      );
      const clockNotice = clockReview(target,ctx.periodStarts,ctx.issuedClock);
      if (clockNotice) review.add(el('p',clockNotice,'ops-warning'));
      if (mode === 'quiet') review.add(el('p','If only the bell times changed, review the affected teachers in Daily Notify before reminders resume.'));
      if (count || skipped.length) {
        const list = el('div',null,'daily-messages');
        for (const item of messages) {
          const row = el('div');
          row.append(el('strong',item.name + ' · ' + item.recipient),el('span',item.summary));
          list.append(row);
        }
        if (skipped.length) list.append(el('h3','Excluded from this send'));
        for (const item of skipped) {
          const row = el('div');
          row.append(el('strong',item.name),el('span',item.reason));
          list.append(row);
        }
        review.add(list);
      }
      review.submit(count ? 'Publish and queue ' + count : 'Publish quietly', async () => {
        check();
        requireThat(clockNotice === clockReview(target,ctx.periodStarts,ctx.issuedClock),
          'The clock changed during review. Check the published hours again.');
        let receipt;
        try { receipt=await save(day,null,release); }
        catch (error) {
          if (error.publicationUnverified) review.actions.lastElementChild.textContent='Check saved publication';
          throw error;
        }
        if (receipt?.recovered) return;
        ctx.status('Published ' + target + (count ? ' · Queued ' + count + '. Check WhatsApp status for delivery.' : ' · No release notices.'));
      });
      review.show();
    });
    dialog.show();
  }
  async function reviewMessages(targetDate) {
    try {
      const { messages, publication, enabled, knownRelease, legacyAccount } = await ctx.whatsapp('dailyNotices', {
        date: targetDate,
      });
      if (tab !== 'Notify' || date !== targetDate || destroyed) return;
      const dialog = modal('WhatsApp · ' + targetDate, true);
      dialog.add(
        el(
          'p',
          enabled
            ? 'Published duties only. Acknowledgement is separate from delivery.'
            : 'Dispatch is off. Published duties only.',
        ),
      );
      if (legacyAccount)
        dialog.add(el('p','This older roster did not record the original accounts. Check each teacher in Contacts before sending.', 'hint'));
      if (messages.some(item=>item.status === 'uncertain'))
        dialog.add(el('p','Delivery is uncertain. Check with the provider before contacting that teacher again.', 'hint'));
      if (messages.some(item=>item.status === 'cancelled'))
        dialog.add(el('p','Cancelled notices stay off. Review the teacher and current duties before sending an individual message.', 'hint'));
      if (messages.some(item=>item.timingHeld))
        dialog.add(el('p','Bell times changed. Reminders and escalation for the changed periods are paused. Review and queue the update to resume them, or ask the teacher to acknowledge in My Relief Duties.', 'ops-warning'));
      const reviews = messages.flatMap(item => item.review ? [item.review] : []);
      if (reviews.length) {
        dialog.add(button('Review unsent changes (' + reviews.length + ')', () => {
          const confirm = modal('Review WhatsApp changes', true);
          const requestId = id();
          const details = el('div', null, 'daily-messages');
          for (const row of reviews) {
            const item = el('div');
            item.append(el('strong', row.name + ' · ' + row.recipient), el('span', row.summary));
            details.append(item);
          }
          confirm.add(el('p', targetDate + ' · Only unsent changes. Check each recipient and cancellation.'), details);
          if (messages.some(item=>item.timingHeld && item.review))
            confirm.add(el('p','Queuing these updates resumes scheduled reminders for the changed periods.'));
          confirm.submit('Queue ' + reviews.length + ' WhatsApp ' + (reviews.length === 1 ? 'message' : 'messages'), async () => {
            const result = await ctx.whatsapp('dailyBatch', { date:targetDate, publication, reviews, requestId });
            dialog.close();
            ctx.status('Queued ' + result.queued + '. Check WhatsApp status for delivery.');
          });
          confirm.show();
        }, 'primary'));
      } else if (knownRelease === false) {
        dialog.add(el('p', 'Earlier release history is incomplete. Review each teacher separately.', 'hint'));
      }
      const assigned = messages.filter(item=>item.periods.length || item.timetableChanged);
      const acknowledged = assigned.filter(item=>item.acknowledged).length;
      if (assigned.length) {
        const totals = acknowledged + ' of ' + assigned.length + ' acknowledged · ' +
          (assigned.length - acknowledged) + ' pending';
        const progress = el('progress');
        progress.max = assigned.length;
        progress.value = acknowledged;
        progress.setAttribute('aria-label','Teacher acknowledgements');
        progress.setAttribute('aria-valuetext',totals);
        dialog.add(el('strong',totals),progress);
      }
      const list = el('div', null, 'daily-messages');
      const entries = [];
      for (const item of messages) {
        const row = el('div');
        const status = !item.periods.length && !item.timetableChanged ? 'No remaining duties'
          : item.acknowledged ? 'Acknowledged' : 'Awaiting acknowledgement';
        const detail = item.summary || item.periods.join(', ');
        row.append(
          el('strong', item.name + ' ' + item.recipient),
          el('span', detail),
          el('small', [item.problem, item.previousRecipient ?
            item.status+' at '+item.previousRecipient : item.status, status].filter(Boolean).join(' · ')),
        );
        if (item.timingHeld) row.append(el('strong','Bell change · Reminders paused'));
        if (item.needsPrivateLink && targetDate === today()) {
          const person = ctx.data.days?.[targetDate]?.staff.find(p=>p.id === item.id);
          const latest = ctx.data.archive?.findLast(r=>r.date===targetDate);
          const action = person && latest?.id === publication && dutyLink(ctx,targetDate,person);
          row.append(action || el('small','Refresh and check Manage ad hoc relief.'));
        }
        if (item.canSend)
          row.append(
            button('Review message', () => {
              const confirm = modal('Send published relief?');
              const requestId = id();
              if (item.timingHeld) confirm.add(el('p','Queuing this update resumes scheduled reminders for the changed periods.'));
              confirm.add(
                el('p', item.name + ' · ' + item.recipient),
                el('p', targetDate + ' · ' + detail),
                el(
                  'p',
                  'Previous status · ' +
                    item.status + (item.previousRecipient ? ' at '+item.previousRecipient : '') +
                    '. This sends one WhatsApp message. Only one manual send for these duties.',
                ),
              );
              confirm.submit('Send WhatsApp', async () => {
                await ctx.whatsapp('dailySend', {
                  date: targetDate,
                  publication,
                  staff: item.id,
                  status: item.status,
                  recipient: item.recipient,
                  reviewId: item.reviewId,
                  requestId,
                });
                dialog.close();
                ctx.status('Message queued. Check WhatsApp status for delivery.');
              });
              confirm.show();
            }),
          );
        entries.push({item,row});
      }
      if (entries.length) {
        const search = dialog.field('Find a relief teacher','','search');
        const show = pick('Show teachers',[['all','All teachers'],['pending','Awaiting acknowledgement']]);
        dialog.add(show,el('small','Filters change the list only. Totals and bulk review include all teachers.'));
        const filter = () => {
          const query = search.value.trim().toLowerCase();
          const found = entries.filter(({item}) => String(item.name || '').toLowerCase().includes(query) &&
            (show.value === 'all' || ((item.periods.length || item.timetableChanged) && !item.acknowledged)));
          list.replaceChildren(...found.map(entry=>entry.row));
          if (!found.length) list.append(el('p','No matching teachers.'));
        };
        search.oninput = show.onchange = filter;
        filter();
      } else list.append(el('p','No relief teachers assigned.'));
      dialog.add(list);
      dialog.show();
    } catch (error) {
      ctx.status(error.message);
    }
  }
  async function staffTimetable(target,requested,screen) {
    const status=el('p','Checking the timetable…');
    status.setAttribute('role','status');
    target.tools.append(status);
    ctx.status('Checking the timetable · '+requested);
    try {
      const result=await ctx.readTimetable(requested,screen==='Capacity');
      if (destroyed || target!==ui || date!==requested || tab!==screen || !status.isConnected) return;
      if (!result.day || result.day.date!==requested || (!result.day.lessons?.length &&
          (screen==='Capacity' || !ctx.teacherPattern))) {
        status.textContent='Timetable not yet available for this date.';
        ctx.status('Not yet available · '+requested);
        if (screen==='Capacity') target.tools.append(button('Refresh availability',()=>render()));
        return;
      }
      const baseline=result.source==='baseline';
      status.textContent=result.appliedVersion ? 'Applied suspended timetable · v'+result.appliedVersion+' · '+requested :
        baseline ? 'Baseline timetable · '+requested :
        (result.day.lessons?.length ? 'Published lessons · ' : 'Published timetable · No lessons on ')+requested;
      const reader={...ctx,selectionOwner:ctx,appliedVersion:result.appliedVersion,baselineTimetable:baseline,
        periodStarts:result.periodTimes?.map(time=>time.split(' to ')[0]) ?? ctx.periodStarts};
      ctx.status(status.textContent);
      if (screen==='Capacity') meetingAvailability(target,result.day,{ctx:reader,meeting:result.meeting,refresh:()=>render()});
      else timetable({ui:target,day:result.day,ctx:reader,go,readOnly:true});
    } catch (e) {
      if (!status.isConnected) return;
      status.textContent=e.message;
      ctx.status('Could not load the timetable · '+requested);
      target.tools.append(button('Try again',()=>render()));
    }
  }
  let activeReport;
  function markReport(event) {
    if (tab !== 'Report' || !event.target.closest('[data-absence-form], .report-review')) return;
    if (event.type === 'click' && !event.target.closest('[data-period], .report-reason .ops-actions button')) return;
    if (event.target.matches('.report-review select, [aria-label="Start date"]')) return;
    const entry = root.querySelector('[data-absence-form]');
    if (entry) entry.dataset.reportEditing = 'absence';
  }
  function forgetReport() {
    if (!activeReport) return;
    ctx.cancelRosterOpen?.();
    reportView.resetReview?.();
    delete reportView.resetReview;
    for (const key of Object.keys(activeReport)) delete activeReport[key];
    activeReport = undefined;
    root.querySelector('.ops-report-page')?.replaceChildren();
  }
  const reportDirty = () => root.querySelector('[data-report-editing]');
  function leaveReport(intent) {
    if (intent!=='logout' && stopPlanning?.canLeave?.()===false) return false;
    const edited = reportDirty();
    if (!edited) return true;
    if (['Manage Absence Type','Recess Regression'].includes(edited.dataset.reportEditing)) {
      if (edited.inert || ctx.rosterSaving) {
        ctx.status('Wait for the current save.');
        return false;
      }
      // A failed navigation leaves the rule editor and its guard intact.
      return confirm('Discard unsaved changes in ' + edited.dataset.reportEditing + '?');
    }
    if (edited.hasAttribute('data-absence-form')) {
      ctx.cancelRosterOpen?.();
      if (ctx.rosterSaving) {
        ctx.status('Wait for the current save.');
        return false;
      }
      // Keep the marker until navigation actually succeeds. A failed or
      // interrupted load must leave this private draft protected.
      return confirm(edited.dataset.reportEditing === 'pending'
        ? 'Leave this unconfirmed report? Only the receipt reference will remain. Check the last save before submitting again.'
        : 'Discard this unsaved absence report, including instructions and arrangements?');
    }
    if (!confirm('Discard unsaved report settings?')) return false;
    edited.removeAttribute('data-report-editing');
    return true;
  }
  function warnReport(event) {
    if (!reportDirty()) return;
    event.preventDefault();
    event.returnValue = true;
  }
  async function navigate(event) {
    if (!leaveReport()) {
      history.replaceState(null,'',event.oldURL);
      return;
    }
    ctx.cancelRosterOpen?.();
    const priorDate = new URLSearchParams(location.search).get('date');
    const selected = priorDate && /^20\d\d-\d\d-\d\d$/.test(priorDate) && Number.isFinite(Date.parse(priorDate)) &&
      new Date(priorDate).toISOString().slice(0,10)===priorDate ? priorDate : today();
    if (ctx.brief && !await prepare(initialPage(location,ctx,selected,{}),selected)) {
      if (!destroyed && location.href === event.newURL) history.replaceState(null, '', event.oldURL);
      return;
    }
    if (destroyed) return;
    forgetReport();
    date = selected;
    tab = initialPage(location, ctx, date, coverState);
    render();
  }
  // Duty and absence reviews need only the selected dates. Allocation,
  // publication and user access still require the full editor.
  function prepare(key, selected, until) {
    if (key==='Report' || (key==='Home' && selected===today())) return true;
    if (key==='Absences' && until>selected) return ctx.openRoster(selected,false,until);
    return ctx.openRoster(key==='Duty roster' || key==='Absences' ? selected : undefined);
  }
  async function go(key) {
    if (!leaveReport()) return;
    if (key==='Capacity') meetingMode=true;
    ctx.cancelRosterOpen?.();
    if (ctx.brief && (!(await prepare(key,date)) || destroyed)) return;
    if (key === 'Download') return downloadStapler(ctx, dayAt(), canPublish());
    if (key === 'Settings')
      return editSetting(
        dayAt(),
        admin ? (current, defaults) => save(current, null, false, defaults) : null,
        !canPublish(),ctx,
      );
    forgetReport();
    tab = key;
    if (!offline) {
      const url = new URL(location.href);
      url.hash = encodeURIComponent(key);
      if (key !== 'Lesson cover') url.searchParams.delete('peerRequest');
      history.pushState(null, '', url);
    }
    render();
    window.scrollTo(0, 0);
  }
  async function changeDate(value, draft) {
    const continuing = tab === 'Report' && draft && draft === activeReport;
    const marker = continuing && reportDirty()?.dataset.reportEditing;
    if (!continuing && !leaveReport()) {
      const field = ui.tools.querySelector('[aria-label="Roster date"]');
      if (field) field.value = date;
      return;
    }
    ctx.cancelRosterOpen?.();
    if (ctx.brief && (!(await prepare(tab,value,draft?.until)) || destroyed)) return;
    if (!continuing) forgetReport();
    if (continuing && value !== date) {
      const manages=power || canPublish(value);
      draft.review=retainedReview(draft.review,
        (day,address)=>address===ctx.user.email || (manages && (power || canPublish(day))));
      delete draft.otherReason;
      delete draft.reasonTargets;
      if (!manages) {
        delete draft.alias;
        delete draft.teachers;
      }
    }
    date = value;
    if (!offline) {
      const address = new URL(location.href);
      address.searchParams.set('date', date);
      if (date !== requestedDate) address.searchParams.delete('publication');
      address.searchParams.delete('peerRequest');
      history.replaceState(null, '', address);
    }
    render(draft);
    if (marker) {
      const entry = root.querySelector('[data-absence-form]');
      if (entry) entry.dataset.reportEditing = marker;
    }
  }
  let reportView = {}, stopPlanning;
  function render(draft = {}) {
    // A background redraw has no authority to discard an open draft.
    if (activeReport && draft !== activeReport) {
      if (reportDirty()) return;
      forgetReport();
    }
    stopPlanning?.();
    stopPlanning = null;
    updateDutyDay = undefined;
    updateRequests = undefined;
    ctx.checkRoster?.();
    const viewer = !canPublish();
    const day = dayAt();
    const items = pages(
      !viewer,
      admin || power,
      ctx.rosterInbox ?? (admin || power),
      !!ctx.exchange,
      admin,
    );
    if (offline) {
      ctx.offlineDate = date;
      const tabs = [
        'Relief',
        'Absences',
        'Timetable',
        'Staff',
        'Manage ad hoc relief',
        'Capacity',
        'Workload',
        'Runs',
        'Relief calculations',
      ];
      ui.tabs.replaceChildren(
        ...tabs.map((t) => button(t, () => go(t), tab === t ? 'primary' : '')),
      );
    } else {
      ui.destroy();
      ui = panel(root, ctx.user.email);
      if (!items.some((item) => item.key === tab) || ['Settings', 'Download'].includes(tab))
        tab = 'Home';
      root.classList.add('roster-online');
      ui.tools.before(dayNotice);
      checkDay();
      const back = document.querySelector('#rosterHome');
      if (back) back.onclick = () => go('Home');
      if (tab !== 'Home') breadcrumb(ui, items, tab, go);
    }
    ui.tools.replaceChildren(requiredDate('Roster date', () => date, (d) => changeDate(d, tab==='Stapler' ? {staplerMode:'open'} : draft)));
    rosterWarnings();
    if (ctx.rosterWarning) ui.tools.before(el('p','Saved. ' + ctx.rosterWarning,'ops-warning'));
    if (reportView.tab !== tab || reportView.date !== date)
      reportView = {tab,date,until:date};
    if (tab === 'Home') {
      personalDuties(date);
      return home(ui, ctx, items, go, date, day, !viewer);
    }
    if (!offline && ['Report', 'Mine', 'Absences'].includes(tab)) {
      if (tab === 'Absences' && draft.until) reportView.until = draft.until>=date ? draft.until : date;
      if (tab === 'Report') activeReport = draft;
      absenceCalendar(ctx, ui, date, changeDate, tab, reportView.until, draft, reportView);
      if (tab === 'Mine') myReleases(ctx, ui, render);
      return;
    }
    if (!offline && canPublish() && tab==='Simulation') return showSimulation(ui,ctx,date);
    if (!offline && tab === 'Stapler') {
      const host = ui;
      const mode = draft.staplerMode;
      if (!mode) ui.tools.replaceChildren();
      else {
        const related = ui.tabs.querySelector('.stapler-related');
        if (related) {
          ui.tools.classList.add('stapler-day-switch');
          ui.tools.append(related);
        }
      }
      ctx.status(mode ? 'Loading shared plan…' : 'Loading suspension dates…');
      import('./roster-stapler.js').then(({sharedStapler,staplerDates}) => {
        if (destroyed || ui !== host) return;
        stopPlanning = mode
          ? sharedStapler(ui,ctx,date,render,{mode,back:()=>render(),switchDate:day=>changeDate(day,{staplerMode:'editor'})})
          : staplerDates(ui,ctx,date,(day,choice)=>changeDate(day,{staplerMode:choice}));
      }).catch(error=>{ if (!destroyed && ui === host) ctx.status(error.message); });
      return;
    }
    if (tab==='Capacity' && !viewer) {
      ui.tools.append(button(meetingMode?'Check relief eligibility':'Find meeting time',()=>{
        meetingMode=!meetingMode;
        render();
      }));
    }
    if (!offline && ((viewer && tab==='Timetable') || (tab==='Capacity' && (viewer || meetingMode))))
      return staffTimetable(ui,date,tab);
    if (!offline && tab === 'Timetable') return timetable({ ui, day, ctx, go });
    if (tab === 'Lessons') return editRows('lessons');
    if (!offline && tab === 'Lesson cover')
      return lessonCover({ ui, ctx, date, state: coverState, render, watchRequests });
    if (tab.startsWith('WhatsApp ')) {
      ui.tools.replaceChildren();
      return whatsappView({ ctx, ui, tab, render, date, go });
    }
    const reportColumns = [
      ['period', 'Period'],
      ['className', 'Class / TG', null, lessonLabel],
      ['subject', 'Subject'],
      ['venue', 'Venue'],
      ['cover', 'Relief teacher'],
    ];
    ctx.status(date);
    if (tab === 'Manage ad hoc relief') return editRows('staff', true);
    if (tab === 'My requests' || tab === 'Requests') return requests();
    if (tab === 'Relief calculations') {
      if (offline && ctx.quotaInputs && ctx.quotaInputs.date !== date) {
        ui.tools.append(
          el(
            'p',
            'This file includes workload figures only for ' +
              ctx.quotaInputs.date +
              '. Set weekly R in Staff for other dates.',
          ),
        );
        return ui.render('Relief calculations', [], [['name', 'Teacher']]);
      }
      return quotaView({ ctx, ui, day, admin, visible: !viewer, render,
        save:(updated,quotaReview)=>save(updated,null,null,false,null,{quotaReview}) });
    }
    if (!offline && ['Recess Regression', 'Manage Absence Type'].includes(tab)) {
      const target = el('section', null, 'roster-rules');
      ui.tools.after(target);
      return rosterRules({
        ui: target, tab, day, starts: ctx.periodStarts,
        days: ctx.data.days || {}, published: ctx.data.published || {},
        absenceTypes: ctx.data.absenceTypes, recess: ctx.data.recess, admin,
        save: async (command,{keepEditor}) => {
          await ctx.save(command);
          if (!keepEditor) render();
        },
      });
    }
    if (tab === 'Custom Notifications' && admin) return customNotices(ui, ctx, date, render);
    if (tab === 'Learn') return learn(ui, day, go, !offline && ctx.allocationFolderId &&
      link('Open verbose allocation audit folder', 'https://drive.google.com/drive/folders/' + ctx.allocationFolderId), {
        date, revision:offline ? undefined : ctx.revision,
        source:offline ? 'Offline rules' : ctx.data.days?.[date] ? 'Saved day rules' :
          ctx.data.policy ? 'Current school rules' : 'Default rules',
      }, !offline && ctx.personalQuota ? personalCalculation(ctx,date,viewer,{explain:true}) : null);
    if (!offline && admin && tab === 'Health') return health(ui,ctx,render);
    if (tab === 'Baseline') {
      if (admin && !offline) {
        const host=el('section',null,'baseline-catalogue');
        const tabs=el('div',null,'subnav');
        const saved=button('Saved timetables',()=>render(),'primary');
        saved.setAttribute('aria-current','page');
        tabs.append(saved);
        ui.tools.before(el('h2','Baseline Timetable'),tabs,host,el('h3','Roster days'));
        if (ctx.savedBaselines) import('./roster-baselines.js').then(({catalogue})=>{
          if (host.isConnected) catalogue(host,ctx,today(),render);
        }).catch(error=>{ if (host.isConnected) host.textContent=error.message; });
        tabs.append(button('Baseline upload', async event => {
        const trigger = event.currentTarget;
        trigger.disabled = true;
        try {
          const { importRoster } = await import('./roster-import.js');
          if (trigger.isConnected) await importRoster(ctx, day.date, saved => saved === day.date ? render() : changeDate(saved));
        } catch (error) {
          if (trigger.isConnected) ctx.status(error.message);
        } finally {
          trigger.disabled = false;
        }
      }));
      }
      if (admin && !offline && ctx.savedBaselines) ui.tools.append(button('Reuse saved timetable', async event => {
        const trigger = event.currentTarget;
        trigger.disabled = true;
        try {
          const { reuseDialog } = await import('./roster-baselines.js');
          if (trigger.isConnected) await reuseDialog(ctx, day.date, render, trigger);
        } catch (error) {
          if (trigger.isConnected) ctx.status(error.message);
        } finally {
          trigger.disabled = false;
        }
      }));
      return baseline(ui, ctx.data, saved => {
        changeDate(saved);
        go('Timetable');
      }, () => copyDialog(ctx.data, day, saveOpening, admin && !offline));
    }
    if (tab === 'Statistics') return statistics(ui, ctx, date, statisticsState);
    if (tab === 'Opening balances') return openingBalances(ui, day, admin ? saveOpening : null,
      !offline && admin && ctx.googlePickerApiKey && ctx.googleClientId ? () => pickOpeningCsv(ctx) : null,
      !offline && admin ? ctx.openingHistory : null);
    const editDuty = (d) => {
      if (d < today()) return ctx.status('Completed duty dates are kept for reference.');
      const existing = teamAt(ctx.data,d);
      dutyEditor(ctx,d,render,existing || (ctx.data.onDuty?.[d]?.length ? undefined : null));
    };
    if (!offline && ['Relief', 'Duty roster'].includes(tab) && (admin || power))
      ui.tools.append(button('On duty SMC', () => editDuty(date)));
    if (tab === 'Duty roster') {
      if (!offline && (admin || power)) {
        const periods=ctx.data.dutyPeriods || [];
        const labels=new Map((ctx.absenceContacts || []).map(p=>[p.email,p.name]));
        const names = row => row.emails.map(email=>labels.get(email) || email).join(', ');
        const add = () => {
          let d = date < today() ? today() : date;
          // Start after the selected rotation, not on a skipped weekend within it.
          for (const period of periods) if (period.from<=d && d<=period.to) d=plusDays(period.to,1);
          while (ctx.data.onDuty?.[d]?.length) d=plusDays(d,1);
          dutyEditor(ctx,d,render,null);
        };
        const remove = row => {
          const dialog=modal('Remove duty period');
          dialog.add(el('p',row.from+' to '+row.to+' · '+names(row)),
            el('p','Remove access for the remaining dates in this period? Previous dates and other teams stay unchanged.'));
          dialog.submit('Remove period',async()=>{
            await ctx.save({dutyPeriod:{before:row,after:null}});
            render();
          });
          dialog.show();
        };
        ui.tools.append(button('Add duty period',add,'primary'),
          button('Review coverage', () => reviewDutyCoverage(ctx,date)),
          button(dailyOfficers?'Duty lineup':'Daily dates',()=>{ dailyOfficers=!dailyOfficers;render(); }));
        if (admin && ctx.dutyHistory?.length) ui.tools.append(button('Duty change history',()=>{
          const review=modal('Duty change history',true);
          review.add(el('p','Up to 100 recorded changes, newest first. Times are in Singapore.'));
          const items=el('ol');
          items.style.overflowWrap = 'anywhere';
          const format=new Intl.DateTimeFormat('en-SG',{timeZone:'Asia/Singapore',dateStyle:'medium',timeStyle:'short'});
          for (const row of ctx.dutyHistory) {
            const item=el('li');
            item.append(el('strong',row.action),el('p','Revision '+row.revision+' · '+format.format(row.at)+' · '+row.actor));
            if (!row.changes) item.append(el('p','Earlier record. Team details were not recorded.'));
            else if (!row.changes.length) item.append(el('p','No change to duty access.'));
            else {
              const count = row.changes.reduce((total,change)=>total+change.dates.length,0);
              const details = el('details');
              details.append(el('summary',count + (count===1 ? ' changed date' : ' changed dates')));
              for (const {dates,before,after} of row.changes) {
                const change = el('section');
                change.append(el('strong',dates.join(', ')),
                  el('p','Before · '+(before.join(', ') || 'No officers')),
                  el('p','After · '+(after.join(', ') || 'No officers')));
                details.append(change);
              }
              item.append(details);
            }
            items.append(item);
          }
          review.add(items);
          review.show();
        }));
        if (!dailyOfficers) {
          if (ctx.rosterSummary?.[date]?.missingDuty) ui.tools.append(el('strong','⚠ No SMC scheduled','error'));
          const covered = new Set(periods.flatMap(periodDates));
          const ungrouped = Object.keys(ctx.data.onDuty || {}).filter(d=>!covered.has(d) && ctx.data.onDuty[d]?.length);
          if (ungrouped.length) ui.tools.append(el('span',ungrouped.length+' dates scheduled individually. See Daily dates.'));
          if (!periods.length) ui.tools.append(el('span','Add a row for each team. Choose any start and end dates.'));
          return ui.render('SMC Duty Roster',periods.map(row=>({...row,
            officers:names(row),count:periodDates(row).length,source:row})),[
            ['from','Start date'],['to','End date'],['officers','SMC members on duty'],['count','Days'],
            ['actions','',r=>{
              if(r.to<today()) return el('span','Completed');
              const actions=el('div',null,'buttons');
              actions.append(button('Edit period',()=>dutyEditor(ctx,r.from,render,r.source)),
                button('Remove',()=>remove(r.source)));
              return actions;
            }],
          ]);
        }
      }
      const roster = ctx.data.onDuty || {};
      const missing = Object.keys(ctx.rosterSummary || {}).filter(
        (d) => ctx.rosterSummary[d].missingDuty,
      );
      const dates = [...new Set([...Object.keys(roster), ...missing, date])].sort();
      return ui.render(
        'SMC Duty Roster',
        dates.map((d) => ({
          id: d,
          date: d,
          officers: ctx.rosterSummary?.[d]?.missingDuty
            ? '⚠ No SMC scheduled'
            : (roster[d] || []).join(', '),
        })),
        [
          ['date', 'Date', (r) => button(r.date, () => changeDate(r.date), 'roster-link')],
          ['officers', 'SMC on duty'],
          ['actions', '', (r) => r.date < today() ? el('span','Completed') : button('Edit dates', () => editDuty(r.date))],
        ],
      );
    }
    if (tab === 'Duties') {
      updateDutyDay=myReliefDuties({ui,ctx,date,today:today(),render,request,personalDuties,watchRequests,
        noticePublication:noticeFor(date),
        unavailableRequest:coverState.unavailableRequest});
      return;
    }
    if (tab === 'Updates') {
      ui.tools.append(button('Request relief', request));
      const rows = viewer || visible() ? ctx.data.published?.[date] || [] : [];
      ui.render('Published relief', rows, reportColumns);
      ctx.status(rows.length + ' published periods · ' + date);
      if (!offline && !viewer && ctx.dailyReport) {
        const host = ui;
        import('./roster-daily-report.js').then(({dailyReportPanel}) => {
          if (!destroyed && ui === host) return dailyReportPanel(ui,ctx,date,render);
        }).catch(error=>{ if (!destroyed && ui === host) ctx.status(error.message); });
      }
      return;
    }
    if (tab === 'Relief periods') {
      ui.tools.append(
        el('span', 'Use Shorten or cancel to release cover. Calendar entries stay unchanged.'),
      );
      return editRows('absences');
    }
    if (tab==='Staff' && canPublish()) {
      if (!offline) ui.tools.append(el('p','Roster checks free periods in the dated timetable against absences, other duties, R and relief limits. Use Daily ad hoc for temporary staff.','hint'));
      const blocked=withReports(day);
      const people=day.staff.filter(p=>excludedFromRelief(blocked,p.id));
      if (people.length) {
        const notice=el('details');
        notice.append(el('summary','Unavailable for new relief ('+people.length+')'),
          el('p',offline ?
            'This file keeps the staff restrictions from download. For current eligibility, download a fresh copy from Roster.' :
            'Check the published staff classification and current Contacts status. Changing weekly R does not change this rule.'),
          el('p',people.map(p=>p.name).join(', ')));
        ui.tools.append(notice);
      }
    }
    if (tab === 'Staff' || tab === 'Timetable' || tab === 'Absences')
      return editRows(tab === 'Timetable' ? 'lessons' : tab.toLowerCase());
    if (tab === 'Archive') {
      const releases = new Map((ctx.allocationTrail?.[date] || []).filter(r => r.publication).map(r => [r.id,r]));
      const history = (ctx.data.archive || []).filter((item) => item.date === date).reverse();
      const selected = history.find((x) => x.id === version) || history[0];
      ui.tools.append(
        pick(
          'Publication',
          history.map(x => [x.id, publicationLabel(releases.get(x.id) || {id:x.id})]),
          selected?.id,
          (value) => {
            version = value;
            render();
          },
        ),
      );
      ui.render('Published relief history', selected?.rows || ctx.data.published?.[date] || [], [
        ...reportColumns,
        ['absent', 'Absent teacher'],
        ['origin', 'Source'],
      ]);
      ctx.status(history.length + ' saved publications · ' + date);
      return;
    }
    if (tab === 'Runs') {
      if (offline) {
        ui.render(
          'Auto relief runs',
          (ctx.data.runs || []).filter((r) => r.date === date).reverse(),
          [
            ['at', 'Run time'],
            ['mode', 'Mode'],
            ['actions', 'Evidence', (r) => button('Download text', () => download(r))],
          ],
        );
        return;
      }
      if (admin && ctx.googleClientId) prepareDrive().catch(() => {});
      ui.tools.append(...driveControls());
      const logs = (ctx.allocationLogs || []).filter((log) => log.date === date);
      const raw = viewer ? [] : (ctx.data.runs || []).filter((r) => r.date === date).reverse();
      ctx.status(
        logs.length + ' visible publications · ' + date +
          (admin ? ' · ' + pending().length + ' allocation logs pending across all dates' +
            (ctx.data.folderId ? ' · ' + outstanding().length + ' school exports pending' : '') : ''),
      );
      const upload=admin && ctx.data.allocationDaily?.[date]?.pending;
      if (upload) ui.tools.append(el('p',upload.phase==='reserved'
        ? 'Daily log reserved. Upload has not started. Check visibility and reconnect Drive to continue.'
        : 'Daily log upload unverified. Check the original file in Drive before taking further action.', 'hint'));
      if (!logs.length)
        ui.tools.append(el('span', 'No published allocation log for this date.'));
      else ui.tools.append(button('Download daily log',()=>{
        const daily=dailyAllocationLog(logs,date);
        if (daily) download(daily,daily.name);
      }));
      const events=canPublish() && ctx.allocationTrail?.[date];
      if (events?.length) ui.tools.append(button('Download full duty history',()=>{
        const report=dutyAudit(events,date);
        download(report,report.name);
      }));
      ui.render('Allocation log', [
        ...logs.map(log => ({ ...log, source: publicationLabel(log), published: true })),
        ...raw.map(run => ({ ...run, source: run.mode + ' · Editors only · ' +
          new Date(run.at).toLocaleString('en-SG', {timeZone:'Asia/Singapore'}) + ' SGT', published: false })),
      ], [
        ['source', 'Record and time (Singapore)'],
        ['file', 'Shared Drive', (r) => !r.published ? 'Local download only' : r.file
          ? link('Open file', 'https://drive.google.com/file/d/' + r.file + '/view') : 'Pending'],
        ['actions', 'Evidence', (r) => actions(
          r.published && button('View log', () => {
            const dialog = modal(r.source + ' · ' + r.date, true);
            dialog.add(el('pre', r.text, 'allocation-log'));
            dialog.show();
          }),
          button('Download text', () => download(r)),
        )],
      ]);
      return;
    }
    const planning = withReports(day);
    const s = schedule(planning);
    if (tab === 'Workload') {
      const published = ctx.data.published?.[date];
      const compare = reconcileDuties(display(day, s), published);
      const rows = day.staff.map((person) => {
        const staff = s.staff.find((p) => p.staffId === person.id);
        const duties = s.assignments.filter((a) => a.staffId === person.id);
        const charged = duties.filter(a => a.charge !== 0).length;
        const absence = new Set(
          s.absences.filter((a) => !a.reportOnly && a.staffId === person.id).flatMap((a) => a.periods),
        );
        const baseline = staff.occupied.filter((l) => !absence.has(l.period)).length;
        return {
          id: person.id,
          name: person.name,
          baseline,
          hasBaseline: staff.hasBaseline ? 'Yes' : 'No',
          given: person.given,
          entitlement: person.entitlement,
          absent: absence.size,
          relief: duties.length,
          ...compare(person.id),
          manual: duties.filter((a) => a.origin !== 'automatic').length,
          charged,
          total: baseline + charged,
          remaining: person.quota === '' ? '' : Number(person.quota) - charged,
          annual: staff.annualEntitlement
            ? Number(
                ((100 * (staff.annualGiven + charged)) / staff.annualEntitlement).toFixed(2),
              )
            : person.annual,
        };
      });
      if (!offline && published) {
        const staff = new Set(day.staff.map((p) => p.id));
        for (const row of published) {
          if (!row.coverStaffId || staff.has(row.coverStaffId)) continue;
          staff.add(row.coverStaffId);
          rows.push({ id: row.coverStaffId, name: row.cover, relief: 0, ...compare(row.coverStaffId),
            comparison: 'Missing from draft staff' });
        }
      }
      ui.render('Daily workload', rows, [
        ['name', 'Teacher'],
        ['baseline', 'Attended periods'],
        ['absent', 'Unavailable periods'],
        ['relief', offline ? 'Relief' : 'Draft relief'],
        ...(offline ? [] : [['published', 'Published relief'], ['comparison', 'Duty comparison']]),
        ['manual', 'Manual / SMC / peer'],
        ['charged', 'R used'],
        ['total', 'Daily total'],
        ['remaining', 'Weekly R left'],
        ['hasBaseline', 'Has baseline timetable'],
        ['given', 'Annual R given before today'],
        ['entitlement', 'Annual R entitlement before today'],
        ['annual', 'Annual utilisation %'],
      ]);
      ctx.status(rows.reduce((n, r) => n + r.relief, 0) + ' cover periods · ' + date);
      return;
    }
    if (tab === 'Capacity') {
      const options = {ctx, refresh: () => render()};
      if (meetingMode) return meetingAvailability(ui, planning, {...options, snapshot:s});
      const cap = inspectCapacity(s, day.policy, availabilityPeriods(planning, ctx.periodStarts));
      return availability(ui, planning, cap, {...options, snapshot:s, go});
    }
    const rows = display(day, s);
    if (offline || canPublish()) {
      const flagged = list => (list || []).filter(r => reportedConflict(planning, r.coverStaffId, r.period));
      const overlaps = flagged(rows), published = flagged(ctx.data.published?.[date]);
      const labels = list => list.map(r => r.cover + ' P' + r.period).join(', ');
      const excluded=list=>(list || []).filter(r=>excludedFromRelief(planning,r.coverStaffId,r.period));
      const blocked=excluded(rows), liveBlocked=excluded(ctx.data.published?.[date]);
      if (blocked.length || liveBlocked.length) {
        const warning=el('p',[
          'Check relief eligibility. A staff record changed or excludes this teacher from new relief.',
          blocked.length && 'Working roster · '+labels(blocked)+'.',
          liveBlocked.length && 'Publication · '+labels(liveBlocked)+'.',
          'Review future cover in Assign Relief. Started duties stay on record.',
        ].filter(Boolean).join(' '),'banner');
        warning.setAttribute('role','alert');
        ui.tools.append(warning);
      }
      if (overlaps.length || published.length) {
        const warning = el('p', [
          'A cover teacher has reported being away.',
          overlaps.length && 'Review draft cover for ' + labels(overlaps) + '.',
          published.length && 'Published cover still lists ' + labels(published) + '.',
          offline ? 'Review assignments before exporting.' : 'Check Assign Relief before publishing.',
        ].filter(Boolean).join(' '), 'banner');
        warning.setAttribute('role', 'alert');
        ui.tools.append(warning);
      }
      if (!offline && tab === 'Relief') {
        const timing=el('details');
        timing.append(el('summary','Scheduled drafts · '+draftStatus(day)),
          el('p','Times follow the Singapore school clock. Scheduled checks fill eligible gaps. Saved manual choices stay in place. These checks do not publish or send messages. Refresh before acting on a changed roster.'));
        timing.ontoggle=()=>{timing.firstChild.textContent='Scheduled drafts · '+draftStatus(day);};
        ui.tools.append(timing);
        proposalPanel(ui.tools,ctx,date,{schedule:s,state:plannerState});
        const started = new Set(periods(freezeStarted(day,lockStarts(day.date,ctx.periodStarts,ctx.issuedClock)).started));
        const conflict=(plan,r)=>reportedConflict(plan,r.coverStaffId,r.period) || excludedFromRelief(plan,r.coverStaffId,r.period);
        for (const r of rows.filter(r => r.origin === 'peer' && !started.has(r.period) && conflict(planning,r))) {
          const label = r.cover + ' · P' + r.period + ' · ' + lessonLabel(r);
          ui.tools.append(button('Release peer cover · ' + label, () => confirmAction(
            'Release peer cover', label + '. Only this period will reopen. The original absence stays recorded.',
            'Confirm release', async () => {
              const next = dayAt();
              requireThat(next.date === day.date && conflict(withReports(next),r) &&
                next.assignments.some(a => a.origin === 'peer' && a.demandId === r.id && a.staffId === r.coverStaffId),
                'The cover changed. Refresh and check this period.');
              next.assignments = next.assignments.filter(a => a.demandId !== r.id);
              await save(next, null, false, false, {date, demandId:r.id, reason:'Peer cover unavailable'});
            })));
        }
      }
    }
    // The planning pane can show a single period or teacher. Always capture
    // the complete working day before loading Excel or switching dates.
    const dayUi = {...ui,render: (name,list,columns,options) =>
      ui.render(name+' '+day.date,list,columns,{...options,exportLabel:'Export table'})};
    if (offline || canPublish()) {
      const download = button('Export day to Excel', async () => {
        download.disabled = true;
        try {
          const {exportReliefDay} = await import('./roster-day-excel.js');
          await exportReliefDay({date:day.date,rows,offline});
        } catch (error) {
          ctx.status('Excel download failed. '+error.message);
        } finally {
          download.disabled = false;
        }
      });
      download.title = 'All relief for '+day.date+', including teachers and classes outside this view';
      ui.tools.append(download);
    }
    // Keep prior commitments in Daily Notify and full day exports. They are
    // unavailable for reassignment when the teacher no longer matches.
    const retained = new Set(s.demands.filter(d => d.retainedOnly).map(d => d.id));
    const unclear = new Set(s.demands.filter(d => d.reviewVenue).map(d => d.id));
    if (unclear.size) {
      const warning = el('div',null,'banner');
      warning.setAttribute('role','alert');
      warning.append(el('strong','Review shared cover before publishing'),
        el('p','These duties have no single confirmed room. Release each earlier decision to check the lessons separately. Published duties stay unchanged.'));
      for (const row of rows.filter(r => unclear.has(r.id)))
        warning.append(el('p',['P'+row.period,lessonLabel(row),row.venue,row.absent,row.cover || row.origin].filter(Boolean).join(' · ')));
      ui.tools.append(warning);
    }
    const assignable = retained.size ? rows.filter(row => !retained.has(row.id)) : rows;
    if (retained.size && tab !== 'Notify') {
      if (retained.size > unclear.size) ui.tools.append(el('p', 'Earlier decisions without a timetable match are still saved. ' +
        (offline ? 'Release a decision before deleting its absence. Peer cover stays protected.' :
          'Check Relief periods to shorten or cancel them.'), 'hint'));
      if (offline || (canPublish() && unclear.size)) {
        const choices = rows.filter(row => (offline ? retained : unclear).has(row.id) && row.origin !== 'peer');
        if (choices.length) ui.tools.append(button('Release earlier decision', () => {
          const dialog = modal('Release earlier decision');
          const options = choices.map(row => [row.id,
            ['P' + row.period, lessonLabel(row), row.subject, row.absent, row.cover || row.origin].filter(Boolean).join(' · ')]);
          const decision = pick('Saved decision', [['', 'Choose a decision…'], ...options], '');
          decision.required = true;
          dialog.add(el('p', 'Remove only this decision for ' + date + '. The absence stays recorded.'), decision);
          dialog.submit('Confirm release', async () => {
            const next = dayAt();
            requireThat(next.date === day.date && choices.some(row => row.id === decision.value) &&
              schedule(next).demands.some(d => d.id === decision.value && (offline ? d.retainedOnly : d.reviewVenue)),
              'This duty changed. Check the earlier decision again.');
            const clear = updateChoice(next, decision.value, null,
              offline ? '' : 'Shared cover needs a confirmed room', 'release');
            await save(next, null, false, false, clear);
          });
          dialog.show();
        }));
      }
    }
    function showHeld() {
      const pending=peerHolds(s);
      for (const row of assignable) row.pendingUntil=pending.get(row.id);
    }
    if (tab==='Relief' || tab==='Class view') showHeld();
    const live=!offline && canPublish() && ctx.dutyCells && {
      cells:ctx.dutyCells,root,
      started:new Set(periods(freezeStarted(day,lockStarts(date,ctx.periodStarts,ctx.issuedClock)).started)),
      counts:d=>ctx.quotaInputs?.weeklyGivenByDate?.[d],
      update(change) {
        if (change) Object.assign(day,applyCell(day,change));
        else {
          const next=releaseDueHolds(day,Date.now());
          if (next!==day) {
            delete day.peerReservations;
            delete planning.peerReservations;
            Object.assign(day,next);
          }
        }
        Object.assign(planning,day);
        Object.assign(s,{manualBlank:[]},schedule(planning));
        const current=new Map(display(day,s).map(r=>[r.id,r]));
        for (const row of rows) {
          delete row.charge;
          Object.assign(row,current.get(row.id));
        }
        showHeld();
      },
    };
    function watchReservations(refresh) {
      if (!live || !day.peerReservations?.length) return;
      watchRequests(()=>{
        const next=Math.min(...peerHolds(day).values());
        if (next>Date.now()) return next;
        refresh();
        return Math.min(...peerHolds(day).values());
      });
    }
    function owner(row) {
      const demand=s.demands.find(d=>d.id===row.id);
      return demand.absentStaffIds[0] ?? 'recess:'+demand.classId;
    }
    if (tab === 'Class view') {
      const open=row=>{
        Object.assign(plannerState,{date,id:owner(row),period:row.period,demandId:row.id});
        go('Relief');
      };
      classView(dayUi,assignable,open);
      if (live) {
        const refresh=change=>{
          live.update(change);
          classView(dayUi,assignable,open,true);
        };
        stopPlanning=observeDuties(live.cells,date,root,refresh).close;
        watchReservations(refresh);
      }
      return;
    }
    reportColumns.splice(4, 0, ['absent', 'Absent teacher']);
    reportColumns.push(
      [
        'origin',
        'Source',
        (r) => {
          if (r.pendingUntil) return 'Awaiting colleague · '+r.origin;
          if (r.origin === 'No relief') return r.origin;
          if (r.charge === 0) return el('span', 'Combined · 0 R', 'roster-protected');
          if (['automatic', 'Unfilled'].includes(r.origin) &&
            !day.assignments.find(a => a.demandId === r.id)?.protected) return r.origin;
          const badge = el('span', r.origin + ' · protected', 'roster-protected');
          badge.title =
            'Both automatic actions preserve this assignment. Use Assign to change or clear it.';
          return badge;
        },
      ],
      [
        'actions',
        'Assignment',
        (r) => {
          if (live) {
            const control=button(r.origin==='peer'?'Peer cover':'Assign',()=>live.open(owner(r),r));
            control.dataset.dutyCell=r.id;
            return control;
          }
          return r.origin === 'peer' ? 'Peer cover' : r.origin === 'No relief' ?
          (offline ? button('Resume cover', async () => {
            const next = dayAt();
            updateChoice(next, r.id, null, '', 'resume');
            await save(next);
          }) : 'No relief') :
          button('Assign', () => {
            const a = day.assignments.find((a) => a.demandId === r.id);
            const choices = inspectCapacity(
              {
                ...s,
                assignments: s.assignments.filter((c) => c.demandId !== r.id),
              },
              day.policy,
              [r.period],
            ).periods[0].green;
            const inputs = form(
              lessonLabel(r) + ' · ' + r.subject + ' · Period ' + r.period,
              [
                ['decision', 'Cover decision', [
                  ['assign', 'Assign or clear'],
                  ['combine', 'Combine classes · 0 R'],
                  ['skip', 'No relief needed'],
                ]],
                [
                  'staffId',
                  'Cover',
                  [
                    ['', 'Unfilled'],
                    ...names(day.staff).filter(([id]) => id === a?.staffId ||
                      (!excludedFromRelief(planning,id,r.period) && !reportedConflict(planning, id, r.period))).map(([id, name]) => [
                      id,
                      name + (choices.includes(id) ? '' : ' · Check limits'),
                    ]),
                  ],
                ],
                ['origin', 'Source', ['manual', 'smc']],
                ['overrideReason', 'Reason visible to staff (optional)', 'text',
                  { maxLength: 250, placeholder: 'No personal or absence details' }],
              ],
              {
                decision: a?.charge === 0 ? 'combine' : 'assign',
                staffId: a?.staffId || '',
                overrideReason: a?.overrideReason || '',
                origin: a?.origin === 'automatic' ? 'manual' : a?.origin || 'manual',
              },
              async (value) => {
                const next = dayAt();
                const clear = updateChoice(next, r.id, value.staffId, value.overrideReason,
                  value.decision, value.origin);
                await save(next, null, false, false, clear, {date,id:r.id});
              },
            );
            enhanceStaffSelect(inputs.staffId);
            inputs.decision.onchange = () => {
              inputs.staffId.disabled = inputs.origin.disabled = inputs.decision.value === 'skip';
            };
          });
        },
      ],
    );
    if (tab === 'Notify') {
      if (!offline && visible() && canPublish())
        ui.tools.append(button('WhatsApp status', () => reviewMessages(date)));
      const notice = lseNotices(ctx, day);
      if (notice) ui.tools.append(notice);
      groupReview(ui.tools,day,rows,s.demands);
      notifySummary(ui, rows, ctx.data.published?.[date]);
      dayUi.render('Daily Notify', rows, reportColumns.slice(0, 7));
    } else {
      if (offline) dayUi.render('Relief', assignable, reportColumns);
      else
        stopPlanning=planner({
          ui:dayUi,
          live,
          day:planning,
          rows: assignable,
          reportColumns,
          schedule: s,
          state: plannerState,
          allocationTrail: canPublish() ? ((ctx.allocationTrail ??= {})[date] ??= []) : undefined,
          assign: async (row, staffId, reason, operation) => {
            const next = dayAt();
            const clear = updateChoice(next, row.id, staffId, reason, operation);
            await save(next, null, false, false, clear, {date,id:row.id});
          },
        });
      if (live) watchReservations(live.refresh);
      for (const [title, mode] of [
        ['Auto relief', 'auto'],
        ['Fill gaps', 'fill-only'],
      ])
        ui.tools.append(
          button(
            title,
            () =>
              confirmAction(
                title,
                mode === 'auto'
                  ? 'Recalculate automatic assignments and preserve manual, peer and SMC assignments?'
                  : 'Keep all assignments and cover open periods?',
                title,
                async () => {
                  const locks = lockStarts(planning.date,ctx.periodStarts,ctx.issuedClock);
                  const result = run(freezeStarted(releaseDueHolds(planning,Date.now()),locks), id(), mode, new Date().toISOString(),
                    date=>ctx.quotaInputs?.weeklyGivenByDate?.[date]);
                  await save(result.day, result.report);
                },
              ),
            mode === 'auto' ? 'primary' : '',
          ),
        );
      ui.tools.append(
        admin
          ? button('Settings', () =>
              editSetting(day, (current, defaults) => save(current, null, false, defaults),false,ctx),
            )
          : button('System config', () => editSetting(day, null,false,ctx)),
        button('Started periods', () =>
          form(
            'Exclude started periods',
            [['started', 'Periods', 'text', { placeholder: pHint }]],
            { started: day.started },
            ({ started }) => save({ ...day, started }),
          ),
        ),
        button('Copy day', () => copyDialog(ctx.data, day, saveOpening, admin && !offline)),
      );
    }
    if (!offline && canPublish()) ui.tools.append(button('Publish', () => publishRelief(day)));
    if (!offline && canPublish() && ctx.data.published?.[date]) {
      const label = visible() ? 'Hide roster' : 'Show roster';
      ui.tools.append(
        button(label, () =>
          confirmAction(
            label,
            visible()
              ? 'Hide this roster, cancel queued notices and revoke private links? Messages and uploads already in progress may finish. Shared files remain accessible.'
              : 'Show the last publication? Draft edits stay private. Cancelled notices will not restart.',
            label,
            async () => {
              const next = data();
              if (!visible()) requireThat(!next.published[date].some(r => r.id?.endsWith(':shared') && !physicalVenue(r.venue)),
                'The hidden roster has shared cover without a confirmed room. Review the duties and publish a corrected roster.');
              (next.visibility ??= {})[date] = !visible();
              await ctx.save(next);
              render();
              if (visible() && admin && hasDrive(email)) await sync();
            },
          ),
        ),
      );
    }
    if (!offline && ctx.data.published?.[date])
      ui.tools.append(
        el('strong', visible() ? 'Published · school visible' : 'Published · hidden'),
      );
    ctx.status(
      rows.filter((r) => !r.cover && r.origin !== 'No relief').length + ' of ' + rows.length + ' periods unfilled · ' + date,
    );
  }
  if (!offline) {
    document.addEventListener('visibilitychange', checkDay);
    window.addEventListener('focus', checkDay);
    window.addEventListener('hashchange', navigate);
    window.addEventListener('beforeunload', warnReport);
    window.addEventListener('gsis-session-ended', forgetReport);
    for (const name of ['input', 'change', 'click']) root.addEventListener(name, markReport, true);
  }
  render();
  return {
    leaveReport,
    showingReports: () => ['Mine','Absences','Relief','Class view','Notify','Capacity'].includes(tab),
    canRefresh: () => !syncing && !ui.reportsBusy?.() && !reportDirty() &&
      !root.querySelector('.roster-find, .ops-assign-heading input[type=search]')?.value &&
      (['Home','Duties','Lesson cover','Updates','Relief','Class view','Mine','Absences','Notify','Capacity','Duty roster'].includes(tab) ||
        (!canPublish() && ['Timetable','Capacity'].includes(tab))),
    refresh: render,
    destroy() {
      stopPlanning?.();
      stopPlanning = null;
      ctx.cancelRosterOpen?.();
      root.classList.remove('roster-online');
      clearTimeout(midnight);
      document.removeEventListener('visibilitychange', checkDay);
      window.removeEventListener('focus', checkDay);
      window.removeEventListener('hashchange', navigate);
      window.removeEventListener('beforeunload', warnReport);
      window.removeEventListener('gsis-session-ended', forgetReport);
      for (const name of ['input', 'change', 'click']) root.removeEventListener(name, markReport, true);
      forgetReport();
      destroyed = true;
      clearTimeout(warningTimer);
      clearTimeout(retry);
      ui.destroy();
    },
  };
}
