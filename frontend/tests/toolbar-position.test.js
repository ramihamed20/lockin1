import test from 'node:test';
import assert from 'node:assert/strict';
import {readDock, clampDock, snapDock} from '../src/pages/focus-workspace/toolbarPosition.js';
const bounds={left:8,top:64,right:382,bottom:836};
test('corrupt preferences recover without losing the handle',()=>{
  assert.equal(readDock({edge:'unknown'}).edge,'top');
  assert.deepEqual(readDock({edge:'float',x:Infinity,y:-4}),{edge:'float',x:.5,y:0,collapsed:false,orientation:'horizontal'});
});
test('drag remains reachable after rotating to a smaller viewport',()=>{
  assert.deepEqual(clampDock({x:1000,y:1200},bounds,{width:300,height:60}),{x:82,y:776});
  assert.deepEqual(clampDock({x:-100,y:-100},bounds,{width:300,height:60}),{x:8,y:64});
});
test('snap targets use physical edges and leave the middle floating',()=>{
  const rect = {left:60, right:300, top:200, bottom:250};
  assert.equal(snapDock(rect,bounds),'float');
  for (const edge of ['left','right','top','bottom']) {
    assert.equal(snapDock({...rect,[edge]:bounds[edge]},bounds),edge);
  }
  const full = {...rect,left:8,right:382};
  assert.equal(snapDock(full,bounds),'float');
  assert.equal(snapDock(full,bounds,{x:45,y:0}),'right');
});
test('orientation follows dock and is remembered while floating',()=>{
  const side = readDock({edge:'right',collapsed:true});
  assert.equal(side.orientation,'vertical');
  assert.deepEqual(readDock({...side,edge:'float'}),{...side,edge:'float'});
  assert.equal(readDock({...side,edge:'bottom'}).orientation,'horizontal');
  assert.equal(readDock({edge:'left',collapsed:'false'}).collapsed,false);
});

import { expansionPlan } from '../src/pages/focus-workspace/toolbarPosition.js';

test('16 zones expand away from the closest edge, with short axis fallback', () => {
  for (const y of [.125,.375,.625,.875]) for (const x of [.125,.375,.625,.875]) {
    const plan = expansionPlan({edge:'float',x,y}, {left:28,top:80,right:848,bottom:1140});
    assert.equal(plan.direction, x < .25 || x > .75 ? y < .5 ? 'down' : 'up' : x < .5 ? 'right' : 'left');
  }
  assert.equal(expansionPlan({x:.49,y:.25}, {left:0,top:0,right:320,bottom:700}).direction,'down');
});
