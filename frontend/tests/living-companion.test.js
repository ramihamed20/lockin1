import test from "node:test";
import assert from "node:assert/strict";
import { createMotion, samplePart, STATES } from "../src/lib/livingCompanionMotion.js";
import { analyzeEye } from "../src/lib/companionPixelEyes.js";
import { shouldUseLivingCompanion } from "../src/lib/livingCompanionPolicy.js";
import data from "../src/assets/study-companion/original-motion.js";

test("new renderer is restricted to local, staging and explicit E2E builds",()=>{
  assert.equal(shouldUseLivingCompanion(),false);
  assert.equal(shouldUseLivingCompanion({release:"a".repeat(40)}),false);
  assert.equal(shouldUseLivingCompanion({release:"staging-123"}),false);
  assert.equal(shouldUseLivingCompanion({release:"staging-"+"a".repeat(40)}),true);
  assert.equal(shouldUseLivingCompanion({dev:true}),true);
  assert.equal(shouldUseLivingCompanion({fixture:true}),true);
});

test("all motion states retain finite part transforms for both original characters",()=>{
  for(const character of ["boy","girl"]){
    const m=createMotion(character);
    for(const state of STATES){
      assert.equal(m.setState(state),true);
      m.point(9,-8);
      for(let i=0;i<240;i++){
        const pose=m.step(i===10?NaN:1/60);
        assert.ok(Object.values(pose).every(Number.isFinite));
        for(const part of data[character]) assert.ok(Object.values(samplePart(part,m.time,pose)).every(Number.isFinite));
      }
    }
    assert.equal(m.setState("unknown"),false);
  }
});

test("blink and pointer use deterministic, bounded values",()=>{
  const a=createMotion("boy"), b=createMotion("boy");
  a.point(1,-1);b.point(1,-1);
  let minEye=1, maxGaze=0;
  for(let i=0;i<600;i++){
    const p=a.step(1/60);assert.deepEqual(p,b.step(1/60));
    minEye=Math.min(minEye,p.eyeOpen);maxGaze=Math.max(maxGaze,Math.abs(p.gazeX));
  }
  assert.ok(minEye<.5);assert.ok(maxGaze<=12.01);
  a.setState("saved");for(let i=0;i<180;i++)a.step(1/60);assert.equal(a.state,"idle");
});

test("eye segmentation retains original pupil and enclosed highlight, fails closed on blank art",()=>{
  const size=80, pixels=new Uint8ClampedArray(size*size*4);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const r=Math.hypot(x-40,y-40);
    const color=r<13?[12,8,25,255]:r<30?[245,245,245,255]:[15,8,35,255];
    pixels.set(x>=42&&x<=45&&y>=32&&y<=35?[255,255,255,255]:color,(y*size+x)*4);
  }
  const eye=analyzeEye(pixels,size,size);assert.ok(eye);
  const highlight=(33*size+44)*4;
  assert.deepEqual([...eye.pupil.subarray(highlight,highlight+4)],[255,255,255,255]);
  assert.equal(eye.closed[3],0);assert.equal(eye.closed[(40*size+40)*4+3],255);
  assert.equal(analyzeEye(new Uint8ClampedArray(size*size*4),size,size),null);
});
