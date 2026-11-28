// Original /card/ scroll engine: same distance, parallax, perspective, alpha and 5s tour.
// Adapted to sections that may grow to fit longer bilingual copy.
(() => {
"use strict";
const deck=document.querySelector(".deck"),play=document.querySelector("#play");
if(!deck||!play)return;
const slides=[...deck.querySelectorAll(":scope > .scene")],reduce=matchMedia("(prefers-reduced-motion:reduce)");
if(!slides.length)return;
let index=0,timer=0,frame=0;
const dock=document.querySelector(".tour-dock"),prev=document.querySelector("#prev-scene"),next=document.querySelector("#next-scene"),count=document.querySelector("#scene-count"),fill=document.querySelector("#tour-fill");
const locale=document.querySelector(".locale");
const navLinks=[...document.querySelectorAll('header nav a[href^="#"]')];
const groupIds=["overview","reader","programs","vision"];
function render(){
 frame=0;const height=deck.clientHeight;if(!height)return;
 const top=deck.getBoundingClientRect().top;
 let nearest=Infinity;
 slides.forEach((s,i)=>{
  const rect=s.getBoundingClientRect(),distance=(rect.top-top)/Math.max(height,rect.height);
  if(Math.abs(distance)<nearest){nearest=Math.abs(distance);index=i;}
  if(s.classList.contains("hand"))s.classList.toggle("present",Math.abs(distance)<.65);
  if(Math.abs(distance)>1.1)return;
  const d=reduce.matches?0:distance,a=Math.min(1,Math.abs(d));
  s.style.setProperty("--text-y",(-d*42)+"px");
  s.style.setProperty("--art-y",(-d*height*.17)+"px");
  s.style.setProperty("--angle",(d*(i%2?5:-5))+"deg");
  s.style.setProperty("--scale",1-a*.105);
  s.style.setProperty("--light-y",(-d*9)+"%");
  s.style.setProperty("--alpha",1-a*.65);
 });
 document.documentElement.dataset.motion=reduce.matches?"reduced":"active";
 slides.forEach((slide,i)=>{if(i===index)slide.setAttribute("data-current","");else slide.removeAttribute("data-current")});
 if(locale){const url=new URL(locale.href);url.hash=index===0?"":slides[index].id;locale.href=url.href;}
 if(count)count.textContent=String(index+1).padStart(2,"0")+" / "+String(slides.length).padStart(2,"0");
 if(prev)prev.disabled=index===0;
 if(next)next.disabled=index===slides.length-1;
 if(fill)fill.style.width=(100*deck.scrollTop/Math.max(1,deck.scrollHeight-height))+"%";
 const currentGroup=groupIds.filter(id=>slides.findIndex(s=>s.id===id)<=index).at(-1);
 navLinks.forEach(a=>{if(a.getAttribute("href")==="#"+currentGroup)a.setAttribute("aria-current","location");else a.removeAttribute("aria-current");});
}
function schedule(){if(!frame)frame=requestAnimationFrame(render)}
function stop(){
 clearInterval(timer);timer=0;
 play.textContent="▶ "+play.dataset.play;play.setAttribute("aria-pressed","false");
}
function show(i,behavior){
 const target=slides[i];if(!target)return;
 deck.scrollTo({top:deck.scrollTop+target.getBoundingClientRect().top-deck.getBoundingClientRect().top,behavior});
}
play.hidden=false;
if(dock)dock.hidden=false;
if(prev)prev.onclick=()=>{stop();show(Math.max(0,index-1),reduce.matches?"instant":"smooth")};
if(next)next.onclick=()=>{stop();show(Math.min(slides.length-1,index+1),reduce.matches?"instant":"smooth")};
stop();
play.onclick=()=>{
 if(timer){stop();return}
 let current=index;
 if(current===slides.length-1)current=0;
 show(current,"instant");
 play.textContent="Ⅱ "+play.dataset.stop;play.setAttribute("aria-pressed","true");
 timer=setInterval(()=>{
  if(current===slides.length-1){stop();return}
  current++;show(current,reduce.matches?"instant":"smooth");
 },5000);
};
deck.addEventListener("scroll",schedule,{passive:true});
deck.addEventListener("pointerdown",stop);
deck.addEventListener("wheel",stop,{passive:true});
addEventListener("resize",schedule);
if(reduce.addEventListener)reduce.addEventListener("change",()=>{stop();schedule()});else if(reduce.addListener)reduce.addListener(()=>{stop();schedule()});
document.addEventListener("visibilitychange",()=>{if(document.hidden)stop()});
deck.tabIndex=0;
document.addEventListener("keydown",e=>{
 if(["ArrowDown","ArrowUp","PageDown","PageUp","Home","End","Escape"].includes(e.key))stop();
 if(e.defaultPrevented||e.altKey||e.ctrlKey||e.metaKey||/^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(e.target.tagName)||e.target.isContentEditable)return;
 if(!["ArrowDown","ArrowUp","PageDown","PageUp","Home","End"].includes(e.key))return;
 stop();e.preventDefault();
 const amount=e.key.startsWith("Page")?deck.clientHeight*.85:60;
 const target=e.key==="Home"?0:e.key==="End"?deck.scrollHeight:deck.scrollTop+(["ArrowDown","PageDown"].includes(e.key)?amount:-amount);
 deck.scrollTo({top:target,behavior:reduce.matches?"instant":"smooth"});
});
document.querySelectorAll('header a[href^="#"], .skip, .explore-hint').forEach(a=>a.addEventListener("click",e=>{
 const i=slides.findIndex(s=>"#"+s.id===a.getAttribute("href"));if(i<0)return;
 e.preventDefault();stop();show(i,reduce.matches?"instant":"smooth");
 history.replaceState(null,"",a.getAttribute("href"));
}));
document.documentElement.classList.add("motion");
render();
if(location.hash){const initial=slides.findIndex(s=>"#"+s.id===location.hash);if(initial>=0)show(initial,"instant");}
})();
