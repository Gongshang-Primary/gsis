import test from 'node:test';
import assert from 'node:assert/strict';
import { contactChanges } from '../public/teacher-contacts.js';

test('refresh matches existing teacher IDs and protects field edits and locks', () => {
  const base = ['a', 'b', 'c', 'deleted'].map((id) => ({
    id, status: 'Deploy', basicName: id, ttbName: id, notes: '',
  }));
  const rows = structuredClone(base.slice(0, 3));
  rows[0].basicName = 'Draft';
  rows[0].notes = 'Private note';
  rows[1].status = 'Active';
  rows.push({ id: 'new', ttbName: 'New' });
  const original = structuredClone(rows);
  const contacts = [
    { id: 'a', status: 'Inactive', basicName: 'Override', notes: 'Ignore' },
    { id: 'b', status: 'Inactive', basicName: ' Updated ' },
    { id: 'c', status: 'Inactive', basicName: ' ' },
    { id: 'new', status: 'Inactive', basicName: 'Added' },
    { id: 'deleted', status: 'Inactive', basicName: 'Deleted' },
    { id: 'unmatched', status: 'Inactive', basicName: 'Draft' },
  ];
  const result = contactChanges(base, rows, contacts, (id, field) => id === 'c' && field === 'status');
  assert.deepEqual(result, {
    choices: [
      { id: 'a', name: 'a', field: 'status', before: 'Deploy', value: 'Inactive' },
      { id: 'b', name: 'b', field: 'basicName', before: 'b', value: 'Updated' },
    ],
    skipped: 3,
  });
  assert.deepEqual(rows, original);
});

test('blank names, invalid states and equal values never erase draft cells', () => {
  const rows = [{ id: 'a', basicName: 'Name', status: 'Deploy' }];
  for (const contact of [rows[0], { id: 'a', basicName: '', status: 'Other' }, { id: 'a' }])
    assert.deepEqual(contactChanges(rows, rows, [contact], () => false), { choices: [], skipped: 0 });
});
