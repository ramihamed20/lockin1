// Pure, deterministic motion layer. No DOM, no runtime dependency.
import { expressionPose } from "./companionExpression.js";
export const STATES = Object.freeze(["idle","invite","speaking","thinking","saved","settle","correct","encourage","complete","sleepy"]);
const limits = { invite:2.8,saved:1.9,settle:.9,correct:1.9,encourage:2.3,complete:2.8 };
const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
const smooth=(v)=>{const t=clamp(v,0,1);return t*t*(3-2*t);};
const finite=(v,f=0)=>Number.isFinite(v)?v:f;
const approach=(a,b,dt,k)=>a+(b-a)*(1-Math.exp(-dt*k));
export function createMotion(character="boy") {
  const selected=character==="girl"?"girl":"boy";
  let state="idle",time=0,elapsed=0, x=0,y=0,tx=0,ty=0;
  let pose={...expressionPose("idle",0,0,selected),tailBend:0,handBend:0};
  function setState(next) { if(!STATES.includes(next)) return false; state=next;elapsed=0;return true; }
  function point(px,py) {tx=clamp(finite(px),-1,1);ty=clamp(finite(py),-1,1);}
  function step(delta) {
    const dt=clamp(finite(delta),0,.1);time+=dt;elapsed+=dt;
    if(limits[state] && elapsed>=limits[state]) {state="idle";elapsed=0;}
    x=approach(x,tx,dt,7);y=approach(y,ty,dt,7);
    const mapped={correct:"saved",complete:"saved",encourage:"thinking",sleepy:"idle"}[state]||state;
    const goal=expressionPose(mapped,elapsed,time,selected,{x,y});
    const breath=Math.sin(time*1.72+.15*Math.sin(time*.63));
    const drift=Math.sin(time*.81)+.35*Math.sin(time*1.29+.5);
    const quiet=state==="sleepy"?.45:1;
    if(state==="sleepy") goal.eyeOpen=Math.min(goal.eyeOpen,.35);
    goal.y-=breath*1.05*quiet;
    goal.sx*=1-breath*.004*quiet;goal.sy*=1+breath*.009*quiet;
    goal.tilt+=drift*.65*quiet+x*.6;
    goal.head+=drift*.55*quiet+x*3.3+y*1.5;
    goal.tail+=Math.sin(time*1.84+.7)*2.4*quiet;
    goal.tailBend=Math.sin(time*2.1+.85)*8*quiet;
    goal.handBend=Math.sin(time*1.6+.3)*3*quiet;
    if(state==="encourage") {goal.head+=Math.sin(elapsed*3)*1.4;goal.armR-=6*smooth(elapsed/.5);}
    if(state==="complete") {goal.spark=Math.max(goal.spark,.7*Math.sin(Math.PI*clamp(elapsed/2.8,0,1)));}
    if(state==="sleepy") {goal.head+=3;goal.tilt-=1.2;}
    for(const key of Object.keys(goal)) pose[key]=approach(finite(pose[key],goal[key]),goal[key],dt,key==="eyeOpen"?32:key==="spark"?18:12);
    return {...pose};
  }
  return {setState,point,step,get state(){return state;},get time(){return time;}};
}
export function samplePart(piece,clock,pose) {
  const at=((finite(clock)*24)%piece.poses.length+piece.poses.length)%piece.poses.length;
  const a=Math.floor(at),b=(a+1)%piece.poses.length,f=at-a;
  const p=piece.poses[a],q=piece.poses[b];
  const action=({head:"head","left hand":"armL","right hand":"armR",tail:"tail"})[piece.name];
  return {x:195+(piece.pivot[0]-625)*.315,y:382+(piece.pivot[1]-1175+p.y+(q.y-p.y)*f)*.315,
    rotation:(p.rotation+(q.rotation-p.rotation)*f+(action?finite(pose[action]):0))*Math.PI/180};
}
