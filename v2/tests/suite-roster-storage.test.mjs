import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readRoster, writeRoster } from '../server/suite-roster-storage.mjs';

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const changes = [];
  let abort = false;
  const sql = {
    exec: (stmt, ...args) => {
      if (/^(INSERT|DELETE)/.test(stmt)) {
        if (abort && args[0] === 'index') throw Error('Interrupted');
        changes.push(args[0]);
      }
      const query = db.prepare(stmt);
      if (stmt.startsWith('SELECT')) return query.all(...args);
      query.run(...args);
      return [];
    },
  };
  const save = (next) => {
    db.exec('BEGIN');
    try {
      writeRoster(sql, next);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  };
  return { save, changes, sql, setAbort: () => (abort = true) };
}
test('multi-day 4 MB payload with multibyte Unicode, append and narrow update', (t) => {
  const { save, sql, changes } = fixture(t);
  assert.deepEqual(readRoster(sql), {});
  const text = ('🥐'.repeat(180_000) + '字'.repeat(250_000)).repeat(2);
  const data = {
    days: { '2027-01-02': { text }, '2027-01-03': { text } },
    published: { '2027-01-02': [{ cover: 'Ada' }] },
    runs: [
      { id: 'a', text },
      { id: 'b', text: 'second' },
    ],
  };
  save(data);
  assert.deepEqual(readRoster(sql), data);
  for (const { content } of sql.exec('SELECT * FROM suite_roster_data'))
    assert.ok(Buffer.byteLength(content) < 524288);
  changes.length = 0;
  save(data);
  assert.deepEqual(changes, []);
  data.days['2027-01-03'].text = 'trim';
  save(data);
  assert.deepEqual(readRoster(sql), data);
  assert.deepEqual([...new Set(changes)], ['day/2027-01-03']);
  changes.length = 0;
  data.runs.push({ id: 'c', text: 'third' });
  save(data);
  assert.deepEqual(changes, ['run/c', 'index']);
  assert.deepEqual(readRoster(sql), data);
});
test('incomplete write rolls back and previous run evidence cannot be removed', (t) => {
  const { save, sql, setAbort } = fixture(t);
  const old = { days: {}, published: {}, runs: [{ id: 'saved', text: 'keep' }] };
  save(old);
  assert.throws(() => save({ ...old, runs: [] }), /Cannot remove/);
  setAbort();
  assert.throws(() => save({ ...old, days: { '2027-01-01': { staff: [] } } }), /Interrupted/);
  assert.deepEqual(readRoster(sql), old);
});
test('Publication history is chunked independently and old manifest records survive migration', (t) => {
  const { save, sql, changes } = fixture(t);
  const rows = [{ date: '2027-01-04', id: 'first', rows: [{ coverStaffId: 'x' }] }];
  assert.deepEqual(readRoster(sql), {});
  sql.exec(
    'INSERT INTO suite_roster_data VALUES(?,?,?)',
    'index',
    0,
    JSON.stringify({ days: [], published: [], runs: [], other: { archive: rows } }),
  );
  const data = { days: {}, published: {}, runs: [], archive: rows };
  assert.deepEqual(readRoster(sql), data);
  save(data);
  assert.deepEqual(readRoster(sql), data);
  changes.length = 0;
  data.archive.push({ date: '2027-01-04', id: 'second', rows: [] });
  save(data);
  assert.deepEqual(changes, ['snapshot/second', 'index']);
  assert.deepEqual(readRoster(sql), data);
  assert.throws(() => save({ ...data, archive: [] }), /Cannot remove/);
  assert.deepEqual(readRoster(sql), data);
});
