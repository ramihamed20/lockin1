// A lightweight Canvas V2 candidate, preserving the approved PNG and masks.
// Crops each mask once, then renders small textures instead of repeatedly clipping the full PNG.
import data from "../assets/study-companion/original-motion.js";
import {createMotion,samplePart} from "./livingCompanionMotion.js";
import { createPixelEyes } from "./companionPixelEyes.js";
const order=["tail","body","head","left hand","right hand"];
function cropPiece(image,piece) {
  const points=piece.polygon.split(" ").map(v=>v.split(",").map(Number));
  const minX=Math.max(0,Math.floor(Math.min(...points.map(p=>p[0])))),minY=Math.max(0,Math.floor(Math.min(...points.map(p=>p[1]))));
  const maxX=Math.min(image.width,Math.ceil(Math.max(...points.map(p=>p[0])))),maxY=Math.min(image.height,Math.ceil(Math.max(...points.map(p=>p[1]))));
  if(maxX<=minX||maxY<=minY) throw new Error("Invalid original mask: "+piece.name);
  const sprite=document.createElement("canvas");sprite.width=maxX-minX;sprite.height=maxY-minY;
  const c=sprite.getContext("2d");c.beginPath();
  points.forEach(([x,y],i)=>i?c.lineTo(x-minX,y-minY):c.moveTo(x-minX,y-minY));c.closePath();c.clip();c.drawImage(image,-minX,-minY);
  return {piece,sprite,dx:minX-piece.pivot[0],dy:minY-piece.pivot[1]};
}
/** @param {HTMLCanvasElement} canvas @param {HTMLImageElement} image @param {string} character @param {{fps?:number,onError?:(error:unknown)=>void,motion?:Pick<ReturnType<typeof createMotion>,"time"|"setState"|"point"|"step">}} [options] */
export function createLivingPlayer(canvas,image,character,{fps=30,onError=()=>{},motion=createMotion(character)}={}) {
  const ctx=canvas.getContext("2d");if(!ctx)throw new Error("Canvas 2D unavailable");
  const parts=[...data[character==="girl"?"girl":"boy"]].sort((a,b)=>order.indexOf(a.name)-order.indexOf(b.name)).map(p=>cropPiece(image,p));
  const eyes=createPixelEyes(image,character);
  let active=false,dead=false,frame=0,last=null,cap=fps===30?30:60;
  function render(pose){
    ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,canvas.width,canvas.height);
    ctx.imageSmoothingEnabled=false;
    ctx.save();ctx.scale(canvas.width/400,canvas.height/400);ctx.translate(195+(pose.offsetX||0),330+pose.y);ctx.rotate(pose.tilt*Math.PI/180);ctx.scale(pose.sx,pose.sy);ctx.translate(-195,-330);
    for(const {piece,sprite,dx,dy} of parts){
      const p=samplePart(piece,motion.time,pose);ctx.save();ctx.translate(p.x,p.y);ctx.rotate(p.rotation);ctx.scale(.315,.315);
      // Small secondary deformation at the pivot; no artificial facial paint.
      const amount=piece.name==="tail"?pose.tailBend:piece.name.includes("hand")?pose.handBend:0;
      ctx.transform(1,0,amount/300,1,0,0);
      ctx.drawImage(sprite,dx,dy);
      if(piece.name==="head")eyes?.draw(ctx,piece.pivot,pose);
      ctx.restore();
    }
    if(pose.spark>.01){ctx.globalAlpha=pose.spark;ctx.fillStyle="#ffdf83";for(const [x,y,r] of [[99,153,6],[310,179,5],[277,68,4]]){ctx.save();ctx.translate(x,y);ctx.rotate(motion.time*.7);ctx.beginPath();for(let i=0;i<8;i++){const a=i*Math.PI/4-Math.PI/2,v=i%2?r*.3:r;const u=Math.cos(a)*v,w=Math.sin(a)*v;i?ctx.lineTo(u,w):ctx.moveTo(u,w);}ctx.closePath();ctx.fill();ctx.restore();}}
    ctx.restore();
  }
  function tick(now){if(!active||dead)return;frame=requestAnimationFrame(tick);if(last!==null&&now-last<1000/cap-1.5)return;const dt=last===null?0:Math.min(.1,(now-last)/1000);last=now;try{render(motion.step(dt));}catch(error){active=false;cancelAnimationFrame(frame);onError(error);}}
  render(motion.step(0));
  return {setState:motion.setState,point:motion.point,setFps(value){cap=value===30?30:60;},setRunning(value){if(dead||active===value)return;active=value;last=null;if(active)frame=requestAnimationFrame(tick);else cancelAnimationFrame(frame);},destroy(){dead=true;active=false;cancelAnimationFrame(frame);eyes?.destroy();for(const {sprite} of parts){sprite.width=1;sprite.height=1;}}};
}
