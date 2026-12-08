import {spawnSync} from "node:child_process";
import {mkdirSync,writeFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {join} from "node:path";
import data from "../../frontend/src/assets/study-companion/original-motion.js";
import {expressionPose} from "../../frontend/src/lib/companionExpression.js";
import {samplePart} from "./motion-core.mjs";
const here=fileURLToPath(new URL("./",import.meta.url));
const target=join(here,"rive-source");
const order=["tail","body","head","left hand","right hand"];
const durations={idle:4,invite:2.8,speaking:3.8,thinking:4,saved:1.9,settle:.9};
const num=v=>String(Math.round(v*100000)/100000);
const rad=Math.PI/180;
const props=["x","y","rotation","scaleX","scaleY"];
function transform(piece,sprite,pose,t){
  const p=samplePart(piece,t,pose);
  const dx=(sprite.centerX-piece.pivot[0])*.315,dy=(sprite.centerY-piece.pivot[1])*.315;
  const lx=p.x+Math.cos(p.rotation)*dx-Math.sin(p.rotation)*dy-195;
  const ly=p.y+Math.sin(p.rotation)*dx+Math.cos(p.rotation)*dy-330;
  const a=pose.tilt*rad,c=Math.cos(a),s=Math.sin(a);
  return {x:195+c*lx*pose.sx-s*ly*pose.sy,y:330+pose.y+s*lx*pose.sx+c*ly*pose.sy,
    rotation:p.rotation+a,scaleX:.315*pose.sx,scaleY:.315*pose.sy};
}
function poseAt(state,t,character){
  const p=expressionPose(state,t,t,character);
  // A closed, periodic base cycle for idle and thinking; other gestures use the original timeline.
  const breath=Math.sin(t*Math.PI*2/(state==="speaking"?3.8:4));
  p.y-=breath*.8;p.sy*=1+breath*.007;
  return p;
}
for(const character of ["boy","girl"]){
 const project=join(target,character),pieces=[...data[character]].sort((a,b)=>order.indexOf(a.name)-order.indexOf(b.name));
 mkdirSync(project,{recursive:true});
 const cropped=spawnSync(process.env.PYTHON||"python3",[join(here,"crop-rive-assets.py")],{input:JSON.stringify({
   image:fileURLToPath(new URL("../../frontend/src/assets/study-companion/"+character+".png",import.meta.url)),output:project,pieces
 }),encoding:"utf8"});
 if(cropped.status!==0)throw new Error(cropped.stderr||cropped.error?.message||"Sprite crop failed");
 const sprites=JSON.parse(cropped.stdout);
 const lines=['<Rive version="1" kind="fragment">','  <Artboard width="400" height="400" name="Main" id="0:1">'];
 for(let i=0;i<pieces.length;i++){
   const tf=transform(pieces[i],sprites[i],poseAt("idle",0,character),0);
   lines.push('    <Image name="'+pieces[i].name+'" id="0:'+(10+i)+'" assetId="0:'+(60+i)+'" originX="0.5" originY="0.5" '+props.map(k=>k+'="'+num(tf[k])+'"').join(" ")+'/>');
 }
 let idx=0;
 for(const [state,duration] of Object.entries(durations)){
   const frames=Math.round(duration*60),loop=["idle","speaking","thinking"].includes(state);
   const keyframes=Array.from({length:Math.floor(frames/10)+1},(_,i)=>i*10);
   if(keyframes.at(-1)!==frames)keyframes.push(frames);
   lines.push('    <LinearAnimation name="'+state+'" id="0:'+(100+idx++)+'" fps="60" duration="'+frames+'" exportNameValue="export"'+(loop?' loopValue="loop"':'')+'>');
   for(let i=0;i<pieces.length;i++){
     const transforms=keyframes.map(frame=>{const t=frame/60,ending=loop&&frame===frames;return transform(pieces[i],sprites[i],poseAt(state,ending?0:t,character),ending?0:t);});
     lines.push('      <KeyedObject objectId="0:'+(10+i)+'">');
     for(const k of props){
       lines.push('        <KeyedProperty property="'+k+'">');
       keyframes.forEach((frame,j)=>lines.push('          <KeyFrameDouble frame="'+frame+'" value="'+num(transforms[j][k])+'" interpolationType="linear"/>'));
       lines.push("        </KeyedProperty>");
     }
     lines.push("      </KeyedObject>");
   }
   lines.push("    </LinearAnimation>");
 }
 lines.push("  </Artboard>");
 sprites.forEach((sprite,i)=>lines.push('  <ImageAsset file="'+sprite.file+'" name="'+sprite.file+'" id="0:'+(60+i)+'"/>'));
 lines.push("</Rive>");
 writeFileSync(join(project,"scene.rml"),lines.join("\n")+"\n");
 writeFileSync(join(project,"rive.yaml"),"name: "+character+"\nmain: Main\n");
 console.log("Prepared "+project+" — 5 original raster masks, six named timelines.");
}
console.log("Next: rive rive-source/boy --verify; rive rive-source/girl --verify");
