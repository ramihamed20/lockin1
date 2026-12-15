import { eraseStrokeWithPolyline, prepareEraserPolyline, ERASER_MODE } from "./strokeModel.js";
import { annotationBounds } from "../catalog/catalogWorkspaceState.js";
import { shapeIntersectsEraserPath } from "./shapeHitTesting.js";

const INK = new Set(["pen","pencil","highlighter"]);
// Match prepareEraserPolyline: 96 points, with a shared endpoint.
const CHUNK = 96;
let serial = 0;
function svg(tag, attrs) {
  const node = document.createElementNS("http://www.w3.org/2000/svg",tag);
  for (const [name,value] of Object.entries(attrs)) node.setAttribute(name,String(value));
  return node;
}
function boundsOf(points) {
  let x=Infinity,y=Infinity,right=-Infinity,bottom=-Infinity;
  for(const p of points){x=Math.min(x,p.x);y=Math.min(y,p.y);right=Math.max(right,p.x);bottom=Math.max(bottom,p.y);}
  return {x,y,width:right-x,height:bottom-y};
}
function overlaps(a,b,pad) {
  return a && b && a.x<=b.x+b.width+pad && a.x+a.width+pad>=b.x && a.y<=b.y+b.height+pad && a.y+a.height+pad>=b.y;
}
/** Build one index at release; store only nearby mask chunks on each mark. */
export function commitPrecisionSweep(annotations,points,radius,scale,shapeIds=new Set(),idFactory) {
  const prepared=prepareEraserPolyline(points,radius,scale);
  const before=[],after=[],replacements=new Map();
  if(!prepared)return {command:null,replacements};
  const padding=radius/Math.min(scale.x,scale.y);
  const chunks=prepared.precisionErasures.map(mask=>({mask,bounds:boundsOf(mask.points)}));
  for(const original of annotations){
    if(original.locked)continue;
    let fragments;
    if(original.type==="shape" && shapeIds.has(original.id))fragments=[];
    else if(INK.has(original.type)){
      const bounds=annotationBounds(original);
      const local=chunks.filter(c=>overlaps(bounds,c.bounds,padding+Math.max(2,original.width||0)/Math.min(scale.x,scale.y))).map(c=>c.mask);
      if(!local.length)continue;
      const result=eraseStrokeWithPolyline(original,points,radius,ERASER_MODE.PRECISION,idFactory,scale,
        {...prepared,maskCount:local.length,precisionErasures:local});
      if(!result.changed)continue;
      fragments=result.fragments;
    }else continue;
    before.push(original);after.push(...fragments);replacements.set(original.id,fragments);
  }
  return {command:before.length?{type:"replace",before,after}:null,replacements};
}
/** One shared temporary page mask. No stroke clipping, bitmap allocation,
 * or React updates while the pen is down. Only the bounded tail is edited. */
export function createPrecisionEraser(){
  let active=null;
  function detach(s){
    for(const group of s.groups)group.removeAttribute("mask");
    for(const entry of s.previousMasks)entry.sweep.remove();
    for(const mark of s.hidden)mark.style.visibility="";
    s.defs.remove();
  }
  function release(){
    if(!active)return;
    if(active.frame)cancelAnimationFrame(active.frame);
    detach(active);active=null;
  }
  function setVisible(visible){
    if(!active || active.visible===visible)return;
    const s=active;
    if(!visible){
      if(s.frame)cancelAnimationFrame(s.frame);
      flush();
      detach(s);
    }else if(s.layer.isConnected){
      s.layer.append(s.defs);
      for(const group of s.groups)group.setAttribute("mask",s.maskUrl);
      for(const entry of s.previousMasks)entry.mask.append(entry.sweep);
      for(const mark of s.hidden)mark.style.visibility="hidden";
    }
    s.visible=visible;
  }
  function flush(){
    if(!active)return;
    const s=active;s.frame=0;
    // A tap is a circle; a drag is a round-capped path. Painting both at
    // the initial point compounds antialiasing and differs from saved masks.
    if(s.points.length<2)return;
    if(s.dot){s.dot.remove();s.dot=null;}
    if(s.painted===0)s.painted=1;
    let changed=false;
    while(s.painted<s.points.length){
      const p=s.points[s.painted++];
      const coordinate=`${p.x*s.scale.x} ${p.y*s.scale.y}`;
      if(!s.tail||s.count>=CHUNK){
        if(changed&&s.tail)s.tail.setAttribute("d",s.d);
        const prior=s.points[Math.max(0,s.painted-2)];
        s.tail=svg("path",{fill:"none",stroke:"black","stroke-width":s.radius*2,"stroke-linecap":"round","stroke-linejoin":"round"});
        s.sweeps.append(s.tail);
        s.d=`M${prior.x*s.scale.x} ${prior.y*s.scale.y} L${coordinate}`;s.count=2;
      }else{s.d+=` L${coordinate}`;s.count++;}
      changed=true;
    }
    if(changed)s.tail.setAttribute("d",s.d);
  }
  function append(point){
    if(!active)return;
    const s=active,previous=s.points.at(-1)||point;
    if(s.points.length&&Math.hypot(point.x-previous.x,point.y-previous.y)<.05)return;
    s.points.push({x:point.x,y:point.y});
    for(const shape of s.shapes){
      if(s.shapeIds.has(shape.id)||!shapeIntersectsEraserPath(shape,previous,point,s.radius,s.scale))continue;
      s.shapeIds.add(shape.id);
      const mark=s.marks.get(String(shape.id));
      if(mark){mark.style.visibility="hidden";s.hidden.add(mark);}
    }
    if(!s.frame)s.frame=requestAnimationFrame(flush);
  }
  return {
    get active(){return Boolean(active);},
    setVisible,
    begin(layer,point,{radius,scale,annotations}){
      release();if(!layer)return false;
      const targets=[...layer.querySelectorAll("[data-precision-ink] > *")];
      const groups=[];
      const previousMasks=[];
      const marks=new Map([...layer.querySelectorAll('[data-annotation-type="shape"]')].map(mark=>[mark.getAttribute("data-annotation-id"),mark]));
      const id="precision-sweep-"+(++serial);
      const defs=svg("defs",{"aria-hidden":"true"});
      const mask=svg("mask",{id,x:-100,y:-100,width:1200,height:1200,maskUnits:"userSpaceOnUse",maskContentUnits:"userSpaceOnUse"});
      mask.append(svg("rect",{x:-100,y:-100,width:1200,height:1200,fill:"white"}));
      const sweeps=svg("g",{id:id+"-path",transform:`scale(${1/scale.x} ${1/scale.y})`});
      mask.append(sweeps);defs.append(mask);layer.append(defs);
      for(const target of targets){
        // Existing marks have their own committed mask. Compose the new
        // sweep inside it, exactly as the saved vector mask does, rather than
        // applying a second mask to already antialiased pixels.
        const previous=target.querySelector(":scope > defs > mask");
        if(previous){
          const sweep=svg("use",{href:"#"+id+"-path"});
          previous.append(sweep);
          previousMasks.push({mask:previous,sweep});
        }else{
          groups.push(target);
          target.setAttribute("mask",`url(#${id})`);
        }
      }
      active={layer,visible:true,maskUrl:`url(#${id})`,radius,scale,annotations,groups,previousMasks,marks,defs,sweeps,points:[],painted:0,tail:null,dot:null,count:0,d:"",frame:0,hidden:new Set(),shapeIds:new Set(),shapes:annotations.filter(a=>a.type==="shape"&&!a.locked)};
      active.dot=svg("circle",{cx:point.x*scale.x,cy:point.y*scale.y,r:radius,fill:"black"});
      sweeps.append(active.dot);
      append(point);return true;
    },
    append,
    finish(idFactory){
      if(!active)return {command:null,replacements:new Map()};
      const s=active;
      try{return commitPrecisionSweep(s.annotations,s.points,s.radius,s.scale,s.shapeIds,idFactory);}
      finally{release();}
    },
    cancel:release
  };
}
