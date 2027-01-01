import {test} from 'node:test';
import assert from 'node:assert/strict';
import {changeClass,validClasses} from '../public/stapler-classes.js';

const card={id:'a',className:'4A',periods:'1',teachers:['t'],subject:'Art'};
test('Class setup only changes custom rows and parks their cards on removal',()=>{
  const started={lessons:[card]};
  assert.throws(()=>changeClass(started,{action:'delete',name:'4A'}),/custom/);
  assert.throws(()=>changeClass(started,{action:'add',name:'P4 A'}),/already/);
  const added=changeClass(started,{action:'add',name:'4B'});
  assert.deepEqual(added.customClasses,['4B']);
  assert.ok(validClasses(added.customClasses));
  assert.equal(validClasses(['4B','Primary 4B']),false);
  assert.throws(()=>changeClass(added,{action:'rename',name:'4B',next:'4A'}),/already/);
  const revised={...added,lessons:[card,{...card,className:'4B · Group 1',periods:'2'},
    {className:'4B',mat:'class'},{className:'4B',recess:true}]};
  const renamed=changeClass(revised,{action:'rename',name:'4B',next:'4C'});
  assert.deepEqual(renamed.lessons.map(l=>l.className),['4A','4C · Group 1','4C','4C']);
  const removed=changeClass(renamed,{action:'delete',name:'4C'});
  assert.deepEqual(removed.customClasses,[]);
  assert.deepEqual(removed.lessons,[card,{...card,className:'Group 1',groupOnly:true,periods:'',pit:true}]);
  assert.equal(revised.lessons[1].className,'4B · Group 1');
});
