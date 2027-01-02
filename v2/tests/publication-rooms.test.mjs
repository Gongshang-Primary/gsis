import test from 'node:test';
import assert from 'node:assert/strict';
import { school, room } from './fixtures/publication.mjs';
import { writeRoster } from '../server/suite-roster-storage.mjs';

for (const applied of [false, true]) {
  const kind = applied ? 'Applied STAPLER' : 'Baseline';
  test(kind + ' room identity survives a new plan and repeated editions after every label changes', (t) => {
    const f = school(t);
    f.timetable(f.a.short, applied);
    assert.deepEqual(f.occupied(), [f.a.id]);
    f.rename(f.a, { unit: 'X4', name: 'Red room', short: 'RR2' });
    const edition = f.commit(f.request()).publicationReceipt.edition;
    for (let i = 0; i < 11; i++) f.commit({ ...f.request(0, true), edition });
    assert.deepEqual(f.occupied(), [f.a.id]);
    assert.equal(JSON.stringify(f.state().occupancy).includes(f.a.short), false);
  });
  test(kind + ' cannot move to another room just because the short name moved', (t) => {
    const f = school(t);
    f.timetable(f.a.short, applied);
    f.rename(f.a, { short: 'RR2' });
    f.rename(f.c, { short: f.a.short });
    const before = f.snapshot();
    assert.throws(() => f.commit(f.request()), /room|venue|timetable/i);
    assert.equal(f.snapshot(), before);
    assert.deepEqual(f.occupied(), [f.a.id]);
  });
  test(kind + ' cannot silently move to a replacement with the same unit', (t) => {
    const f = school(t);
    f.timetable(f.a.unit, applied);
    f.venue([f.a], [room(f.a.unit, 'New room')]);
    assert.throws(() => f.commit(f.request()), /room|venue|timetable/i);
    assert.deepEqual(f.occupied(), [f.a.id]);
  });
}
test('Republish cannot retire a room used by the applied timetable', (t) => {
  const f = school(t);
  f.timetable(f.a.name, true);
  const before = f.snapshot();
  assert.throws(() => f.commit(f.request(0, true)), /timetable room/);
  assert.equal(f.snapshot(), before);
});

for (const [label, date, period, extra, stop] of [
  ['yesterday', '2099-01-03', '6', {}, false],
  ['ended at 08:30', '2099-01-04', '2', {}, false],
  ['started at 08:30', '2099-01-04', '3', {}, true],
  ['later period', '2099-01-04', '2,4', {}, true],
  ['suspended lesson', '2099-01-05', '2', { suspended: true }, false],
]) {
  test('Republish checks the Singapore clock and dated room use for ' + label, (t) => {
    const f = school(t);
    writeRoster(f.sql, {
      days: { [date]: { date, lessons: [{ venue: f.a.name, periods: period, ...extra }] } },
    });
    const publish = () => f.commit(f.request(0, true));
    if (stop) assert.throws(publish, /timetable room/);
    else assert.doesNotThrow(publish);
  });
}
