import test from "node:test";
import assert from "node:assert/strict";
import { createLivingLabMotion, LIVING_STATES, nextLivingState, safeTrack, labAnchor, labTravelDuration, labPositionForX, nearestLabRail } from "../src/lib/starmoLivingLabMotion.js";
test("experimental poses remain finite for both original characters", () => {
  for (const character of ["boy", "girl"]) {
    const m = createLivingLabMotion(character);
    for (const state of LIVING_STATES) {
      assert.equal(m.setState(state), true);
      for (let i=0;i<120;i++) assert.ok(Object.values(m.step(1/60)).every(Number.isFinite));
    }
    assert.equal(m.setState("invalid"), false);
  }
});
test("idle, wake and quiet behavior are deterministic", () => {
  assert.equal(nextLivingState({idleSeconds:25}), "sitting");
  assert.equal(nextLivingState({idleSeconds:90}), "sleeping");
  assert.equal(nextLivingState({state:"sleeping",event:"tap"}), "wake");
  assert.equal(nextLivingState({event:"recommendation",quiet:true}), "idle");
  assert.equal(nextLivingState({event:"exam"}), "idle");
});
test("safe track stays inside the preview even at small sizes", () => {
  assert.deepEqual(safeTrack(360,108), {min:12,max:240});
  assert.deepEqual(safeTrack(60,108), {min:0,max:0});
});

test("both ledges stay bounded across narrow and rotated displays", () => {
  for (const width of [60, 320, 390, 800]) for (const height of [70, 350, 460]) {
    const low = labAnchor({width,height,position:1,rail:"bottom"});
    const high = labAnchor({width,height,position:0,rail:"upper"});
    for (const a of [low,high]) {
      assert.ok(a.x >= 0 && a.y >= 0 && a.x+a.size <= width && a.y+a.size <= height);
    }
    assert.ok(high.y <= low.y);
    assert.equal(labPositionForX(low.x,low),low.max===low.min?0:1);
  }
});
test("travel duration follows distance, motion preference and speed", () => {
  const from={x:0,y:0},to={x:260,y:0};
  assert.equal(labTravelDuration(from,to,1),2000);
  assert.equal(labTravelDuration(from,to,2),1000);
  assert.equal(labTravelDuration(from,to,1,true),0);
  assert.equal(labTravelDuration(from,from),0);
});
test("quiet mode suppresses unsolicited actions but permits explicit interaction", () => {
  assert.equal(nextLivingState({event:"navigation",quiet:true}),"idle");
  assert.equal(nextLivingState({event:"tap",quiet:true,state:"sleeping"}),"wake");
  assert.equal(nextLivingState({event:"activity",state:"sleeping"}),"wake");
});

test("interrupted climbing settles onto the nearest ledge", () => {
  const options={width:390,height:460,size:108};
  assert.equal(nearestLabRail(200,options),"upper");
  assert.equal(nearestLabRail(295,options),"bottom");
});
test("changing motion speed does not recreate or reset the timeline", () => {
  const motion=createLivingLabMotion("boy");
  motion.setState("walking");
  motion.step(.05);
  const time=motion.time;
  motion.setSpeed(1.5);
  motion.step(.05);
  assert.ok(Math.abs(motion.time-time-.075)<1e-9);
});
