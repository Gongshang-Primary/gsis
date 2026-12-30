import test from 'node:test';
import assert from 'node:assert/strict';
import { publishedGroups } from '../server/lord-groups.mjs';
import { matchingGroups } from '../public/suite-lord.js';

test('LORD reads only the latest publication and projects names, never staff or inactive levels', () => {
  const plan = { classes: [{id:'r', name:'Respect', short:'Rs', levels:[null,null,'A',null,null,null]}],
    ip:{rows:[{classId:'r', name:'old class'}, {name:'P3 Math 12', teachers:{x:'private'}}, {name:' p3 math 12 '}, {name:''}]} };
  const choices = publishedGroups({exec(sql) {
    assert.equal(sql,'SELECT data FROM publications ORDER BY rowid DESC LIMIT 1');
    return [{data:JSON.stringify(plan)}];
  }});
  assert.deepEqual(choices,[{value:'3Rs', label:'3 Respect'}, {value:'P3 Math 12', label:'TG'}]);
  for (const term of ['3rs','3 resp','SpeC']) assert.deepEqual(matchingGroups(choices,term),[choices[0]]);
  assert.deepEqual(matchingGroups(choices,'ATH 1'),[choices[1]]);
  assert.deepEqual(matchingGroups(choices,'My own activity'),[]);
  assert.deepEqual(publishedGroups({exec:()=>[]}),[]);
});
