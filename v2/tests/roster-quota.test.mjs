import test from 'node:test';
import assert from 'node:assert/strict';
import V1 from '../../shared/relief.js';
import { schoolReport } from '../public/school-stats.js';
import {quotaFixture,admin,monday} from './roster-quota-fixture.mjs';
import {readRoster,writeRoster} from '../server/suite-roster-storage.mjs';
import {emptyDay} from '../public/suite-roster-policy.js';
import {
  quotaInputs,
  defaultQuotaSettings,
  validateQuotaSettings,
  calculateQuotas,
} from '../public/roster-quota.js';

test('Exported relief details preserve the full fraction before flooring',()=>{
  const input={average:12,staff:[{id:'t',name:'T',teaching:12,offload:0,form:0,pd:0,duties:0,other:0}]};
  const [row]=calculateQuotas(input,{...defaultQuotaSettings(),weeklyPeriods:84,timetablePeriods:70,siuePercent:100});
  assert.equal(row.quota,50);
  assert.match(row.details,/\(70 \/ 84\) × \(84 − 24\).* = 50/);
  assert.doesNotMatch(row.details,/0\.83333 ×/);
});

test('Apply R rejects a republished Deploy plan even when its name and the Roster revision are unchanged',t=>{
  const {suite,sql,deploy,data,close}=quotaFixture();
  t.after(close);
  const day=data.days[monday]=emptyDay(monday);
  day.staff=[{id:'contact0',name:'Test',available:'',group:'EO',quota:''}];
  writeRoster(sql,data);
  const read=()=>suite.run('roster','state',admin);
  const current=read();
  const review={date:monday,revision:current.revision,edition:current.quotaInputs.revision};
  const save=(guard)=>suite.run('roster','save',admin,{expectedActor:admin.email,expectedRole:admin.role,
    revision:current.revision,quotaReview:guard,data:{...data,days:{[monday]:{...day,staff:[{...day.staff[0],quota:'4'}]}}}});
  deploy();
  assert.throws(()=>save(review),{status:409,message:/Deploy/});
  assert.equal(readRoster(sql).days[monday].staff[0].quota,'');
  const fresh={...review,edition:read().quotaInputs.revision};
  assert.throws(()=>save({...fresh,revision:current.revision+1}),{status:409});
  assert.equal(read().revision,current.revision);
  save(fresh);
  assert.equal(readRoster(sql).days[monday].staff[0].quota,'4');
  assert.equal(readRoster(sql).days[monday].staff[0].available,'');
});

function fixture() {
  const groups = ['4/5', 'FAJT', 'SRE', 'UT', 'CAJT', 'HOD'].map((id) => ({
    id,
    short: id,
    employment: id !== 'HOD',
  }));
  const teachers = ['staff', '4/5', 'FAJT', 'UT', 'SRE', 'CAJT', 'Active', 'Inactive'].map((id) => ({
    id,
    staffId: 'stable-' + id,
    ttbName: id === 'staff' ? 'Sam' : 'Lee ' + id,
    notes: 'Private',
    status: ['Active', 'Inactive'].includes(id) ? id : 'Deploy',
    appointmentId: id === 'staff' ? 'h' : '',
    employmentIds: groups.some((g) => g.id === id) ? id : '',
    subjectIds: id === 'staff' ? 'Art' : '',
  }));
  const subjects = ['FT', 'EL', 'PHE', 'Art', 'PD', 'Assembly'].map((id) => ({ id, short: id }));
  const classes = ['a', 'b'].map((id) => ({ id, short: id, levels: ['', null, null, null, null, null] }));
  const loads = [
    { level: 'P1', FT: '2', EL: '10', PHE: '1.5', PD: '2', Assembly: '1', Art: '3' },
    { level: 'P2', PHE: '2.5' },
  ];
  const rows = [{ id: 'tg', classId: '', levels: ['P1', 'P2'], subjectId: 'PHE', referenceLevel: 'P2' }];
  const assignment = (teacherId, subjectId, rowId = 'P1:a') => ({ teacherId, subjectId, rowId, level: 'P1' });
  const assignments = [
    assignment('staff', 'FT'),
    assignment('staff', 'PD'),
    assignment('staff', 'EL'),
    assignment('staff', 'Assembly'),
    assignment('staff', 'PHE', 'tg'),
    assignment('4/5', 'EL'),
    assignment('FAJT', 'Art'),
    assignment('CAJT', 'Art'),
    assignment('UT', 'FT'),
    assignment('UT', 'EL', 'P1:b'),
  ];
  return {
    teachers,
    groups,
    subjects,
    classes,
    loads,
    types: subjects.map((s) => ({ id: s.id, mode: s.id === 'PHE' ? 'tg' : 'class' })),
    appointments: [{ id: 'h', short: 'HOD EL' }],
    memberships: { h: ['HOD'] },
    ip: { rows, assignments },
    offloads: [
      { targets: 'g:HOD', rate: '30' },
      { targets: 'g:4/5', rate: '20' },
      { targets: 'g:UT', rate: '', cap: '14.5' },
    ],
    specifics: {
      Assembly: { teaching: false },
      PHE: { specialist: true, suffix: 'PE' },
      Art: { specialist: true },
    },
    safety: [{ days: [0, 1, 2], teachers: { 0: 'staff', 1: 'UT' } }],
    plts: [{ id: 'one' }, { id: 'two' }],
    placements: { plts: { one: { hod: ['staff'], members: ['staff', 'UT'] }, two: { members: ['staff'] } } },
    pdPeriods: 2,
  };
}

test('published projection counts assignments once each, includes all co-teachers and strips private data', () => {
  const plan = fixture(),
    saved = structuredClone(plan);
  const inputs = quotaInputs(plan);
  assert.equal(inputs.staff.length, 6);
  assert.ok(!JSON.stringify(inputs).includes('Private'));
  const t = inputs.staff[0];
  assert.equal(t.id, 'stable-staff');
  assert.deepEqual([t.teaching, t.form, t.other, t.pd, t.duties], [12.5, 2, 1, 4, 1]);
  assert.equal(t.offload, 0.3);
  assert.equal(inputs.staff[1].offload, 0); // 4/5 already reduces the budget.
  assert.deepEqual(t.specialists, ['Art']); // PE assignment alone cannot confer PE classification.
  const [calculated] = calculateQuotas(inputs);
  assert.match(calculated.details, /HOD 30%/);
  assert.match(calculated.details, /SIUE 90% \(Art\)/);
  assert.deepEqual(plan, saved);
});

test('Roster uses actual teaching and V1 full time headcount. School Stats uses planned occupancy and its own denominator', () => {
  const plan = fixture();
  const inputs = quotaInputs(plan);
  const school = schoolReport(plan);
  // V1 includes the UT and SRE, even with zero teaching. V2 School Stats includes
  // the 4/5 officer instead. CAJT follows the FAJT budget and denominator in Roster.
  assert.deepEqual([inputs.demand, inputs.headcount, inputs.average], [38.5, 3, 38.5 / 3]);
  assert.equal(school.full, 2);
  assert.equal(school.actual, 45.5);
  assert.ok(school.planned > school.actual);
  assert.notEqual(school.demand, inputs.average);
  const [staff, part, fajt, ut, sre, cajt] = calculateQuotas(inputs);
  assert.equal(staff.allowance, 0.3 * inputs.average);
  assert.equal(part.budget, 84 * 0.8);
  assert.equal(part.factor, 60 / 84);
  assert.equal(fajt.budget, 65);
  assert.equal(cajt.factor, 1);
  assert.equal(fajt.quota, cajt.quota);
  assert.equal(ut.capBasis, 'total');
  assert.equal(ut.capWorkload, 15);
  assert.equal(ut.quota, 0);
  assert.equal(sre.quota, null);
  assert.match(sre.reason, /Daily SRE/);
  plan.teachers[0].manualOffload = '45';
  plan.ip.assignments.push({ rowId: 'P1:a', level: 'P1', subjectId: 'EL', teacherId: 'SRE' });
  const changed = calculateQuotas(quotaInputs(plan));
  assert.equal(changed[0].offload, 0.45);
  assert.match(changed[0].details, /Custom 45%/);
  assert.equal(changed[4].factor, 1);
  assert.equal(changed[4].budget, 65);
});

test('missing teaching blocks the reference, missing non teaching only affects its assignee and zero remains valid', () => {
  const plan = fixture();
  plan.loads[0].Assembly = '';
  let result = calculateQuotas(quotaInputs(plan));
  assert.equal(result[0].quota, null);
  assert.ok(Number.isInteger(result[1].quota));
  plan.loads[0].Assembly = '0';
  assert.ok(Number.isInteger(calculateQuotas(quotaInputs(plan))[0].quota));
  plan.loads[0].EL = '';
  assert.equal(quotaInputs(plan).demand, null);
  result = calculateQuotas(quotaInputs(plan));
  assert.ok(result.every((t) => t.quota === null));
  assert.deepEqual(calculateQuotas(quotaInputs(null)), []);
});

test('V1 default SIUE 190, specialist default 90, blank inherits, zero is literal and lowest configured modifier wins', () => {
  const inputs = quotaInputs(fixture());
  const cfg = defaultQuotaSettings();
  assert.equal(cfg.siuePercent, 190);
  assert.deepEqual(cfg.siuePercentBySpecialism, { PE: 90, Art: 90, Music: 90 });
  cfg.siuePercentBySpecialism.Art = '';
  assert.equal(calculateQuotas(inputs, cfg)[0].siuePercent, 190);
  cfg.siuePercentBySpecialism.Art = 120;
  cfg.siuePercentBySpecialism.PE = 0;
  inputs.staff[0].specialists = ['Art', 'PE'];
  const [r] = calculateQuotas(inputs, cfg);
  assert.equal(r.siuePercent, 0);
  assert.equal(r.siuePeriods, 0);
  assert.equal(r.siueBasis, 'PE');
  for (const invalid of [
    { fourFifthsFraction: 0 },
    { weeklyPeriods: 20 },
    { fajtWeeklyPeriods: 101 },
    { timetablePeriods: -5 },
    { siuePercent: NaN },
    { siuePercentBySpecialism: { Music: -2 } },
    { extra: true },
  ]) {
    assert.throws(() => validateQuotaSettings({ ...cfg, ...invalid }));
  }
});

test('parity with V1 whole week formula across 900 individual calculations, including half periods, budgets, caps and SIUE', () => {
  let count = 0;
  for (const employment of ['Full time', '4/5', 'FAJT', 'UT', 'SRE'])
    for (const teaching of [0, 0.5, 4, 12, 18, 20, 21, 22, 29.5, 45])
      for (const cap of [null, 24.5, 35])
        for (const siuePercent of [0, 90, 190])
          for (const rate of [0, 30]) {
            const cfg = { ...defaultQuotaSettings(), siuePercent };
            const person = {
              id: 'x',
              name: 'Sam',
              teaching,
              form: 4,
              pd: 2,
              duties: 1,
              other: 1,
              employment,
              offload: 1 - (1 - rate / 100),
              cap,
              specialists: [],
            };
            const teacher = { id: 'x', name: 'Sam', employment };
            const baseline = { id: 'y', name: 'Alex' };
            const rows = [teacher, baseline].map((t) => ({
              teacher: t,
              active: true,
              rules: {
                eligible: true,
                matched: [{ percent: rate }],
                cap,
                capBasis: employment === 'UT' ? 'total' : 'teaching',
              },
              Teaching: t === teacher ? teaching : 22,
              FTT: 4,
              pd: 2,
              duties: 1,
              otherNonTeaching: 1,
            }));
            const legacy = V1.analyse(
              { teachers: [teacher, baseline], relief: { ...V1.defaults(), ...cfg } },
              { rows, totals: { Teaching: teaching + 22 } },
            );
            const [row] = calculateQuotas({ staff: [person], average: legacy.reference.T_avg }, cfg);
            const expected = legacy.byTeacher.x;
            assert.deepEqual(
              [row.quota, row.weight, row.normalQuota, row.capHeadroom],
              [expected.quota, expected.Wi, expected.normalQuota, expected.capHeadroom],
            );
            count++;
          }
  assert.equal(count, 900);
});
