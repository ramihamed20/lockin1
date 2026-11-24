(() => {
  "use strict";
  const scenes=[...document.querySelectorAll(".scene")];
  const play=document.getElementById("play");
  if(!scenes.length||!play)return;
  const reduced=matchMedia("(prefers-reduced-motion: reduce)");
  let frame=0,timer=0,index=0;
  const clamp=(x,min,max)=>Math.min(max,Math.max(min,x));
  function render(){
    frame=0;
    const h=window.innerHeight;
    document.documentElement.dataset.motion = reduced.matches ? "reduced" : "active";
    let closest=Infinity;
    scenes.forEach((scene,i)=>{
      const rect=scene.getBoundingClientRect();
      const delta=(rect.top+rect.height/2-h/2)/Math.max(h,1);
      if(Math.abs(delta)<closest){closest=Math.abs(delta);index=i;}
      const visible=rect.bottom>h*.10 && rect.top<h*.82;
      scene.classList.toggle("in-view",visible);
      if(rect.bottom<0||rect.top>h)return;
      const d=reduced.matches?0:clamp(delta*1.65,-1,1);
      scene.style.setProperty("--text-y",(-d*48)+"px");
      scene.style.setProperty("--art-y",(-d*95)+"px");
      scene.style.setProperty("--art-scale",String(1-Math.abs(d)*.16));
      scene.style.setProperty("--device-x",(d*65)+"px");
      scene.style.setProperty("--device-x-opposite",(-d*65)+"px");
      scene.style.setProperty("--art-angle",(d*7)+"deg");
      scene.style.setProperty("--stack-y",(d*56)+"px");
      scene.style.setProperty("--stack-y-opposite",(-d*56)+"px");
    });
  }
  function schedule(){if(!frame)frame=requestAnimationFrame(render);}
  function stop(){
    if(timer){clearInterval(timer);timer=0;}
    play.textContent=play.dataset.play;
    play.setAttribute("aria-pressed","false");
  }
  function show(i){scenes[i].scrollIntoView({block:"start",behavior:reduced.matches?"auto":"smooth"});}
  play.hidden=false;
  document.documentElement.classList.add("motion");
  play.addEventListener("click",()=>{
    if(timer){stop();return;}
    if(index===scenes.length-1){index=0;show(0);}
    let next=index;
    play.textContent=play.dataset.stop;
    play.setAttribute("aria-pressed","true");
    timer=setInterval(()=>{if(next>=scenes.length-1){stop();return;}show(++next);},10000);
  });
  addEventListener("scroll",schedule,{passive:true});
  addEventListener("resize",schedule,{passive:true});
  addEventListener("wheel",stop,{passive:true});
  addEventListener("touchstart",e=>{if(!play.contains(e.target))stop();},{passive:true});
  document.addEventListener("pointerdown",e=>{if(!play.contains(e.target))stop();});
  document.addEventListener("keydown",e=>{if(["ArrowUp","ArrowDown","PageUp","PageDown","Home","End","Escape"].includes(e.key))stop();});
  document.addEventListener("visibilitychange",()=>{if(document.hidden)stop();});
  reduced.addEventListener?.("change",()=>{stop();schedule();});
  schedule();
})();
