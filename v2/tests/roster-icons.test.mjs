import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pages } from '../public/roster-home.js';

test('Roster assigns one distinct, available symbol to every task', async () => {
  const sprite = await readFile(new URL('../public/roster-icons.svg', import.meta.url), 'utf8');
  const tasks = pages(true, true, true, true, true);
  assert.equal(new Set(tasks.map(task => task.icon)).size, tasks.length);
  for (const {icon} of tasks) assert.equal(sprite.split('id="' + icon + '"').length, 2, icon);
  assert.equal(tasks.find(t => t.key === 'Stapler').primary, true);
  assert.equal(tasks.find(t => t.key === 'Download').primary, false);
});
