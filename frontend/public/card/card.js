const english=document.documentElement.lang==="en";

const deck=document.querySelector('.deck'),slides=[...deck.children],play=document.querySelector('#play'),reduce=matchMedia('(prefers-reduced-motion:reduce)');
let index=0,timer=0,frame=0;
function render(){
 frame=0;const height=slides[0].offsetHeight;if(!height)return;
 const progress=deck.scrollTop/height;index=Math.max(0,Math.min(slides.length-1,Math.round(progress)));
 slides.forEach((s,i)=>{const distance=i-progress;if(s.classList.contains('hand'))s.classList.toggle('present',Math.abs(distance)<.65);if(Math.abs(distance)>1.1)return;
 const d=reduce.matches?0:distance,a=Math.min(1,Math.abs(d));
 s.style.setProperty('--text-y',(-d*42)+'px');s.style.setProperty('--art-y',(-d*height*.17)+'px');s.style.setProperty('--angle',(d*(i%2?5:-5))+'deg');s.style.setProperty('--scale',1-a*.105);s.style.setProperty('--light-y',(-d*9)+'%');s.style.setProperty('--alpha',1-a*.65)});

}
function schedule(){if(!frame)frame=requestAnimationFrame(render)}
function stop(){
 clearInterval(timer);timer=0;
 play.textContent=english?'▶ Play showcase':'▶ تشغيل العرض';play.setAttribute('aria-pressed','false');
}
play.onclick=()=>{
 if(timer){stop();return}
 let current=Math.min(slides.length-1,Math.max(0,Math.round(deck.scrollTop/slides[0].offsetHeight)));
 if(current===slides.length-1)current=0;
 function show(behavior){deck.scrollTo({top:slides[current].offsetTop-slides[0].offsetTop,behavior})}
 show('instant');
 play.textContent=english?'Ⅱ Pause showcase':'Ⅱ إيقاف العرض';play.setAttribute('aria-pressed','true');
 timer=setInterval(()=>{
  if(current===slides.length-1){stop();return}
  current++;show(reduce.matches?'instant':'smooth');
 },5000);
};
deck.addEventListener('scroll',schedule,{passive:true});deck.addEventListener('pointerdown',stop);deck.addEventListener('wheel',stop,{passive:true});addEventListener('resize',schedule);reduce.addEventListener('change',schedule);document.addEventListener('visibilitychange',()=>{if(document.hidden)stop()});
deck.tabIndex=0;
document.addEventListener('keydown',e=>{
 if(!['ArrowDown','ArrowUp','PageDown','PageUp','Home','End'].includes(e.key))return;
 stop();e.preventDefault();
 const amount=e.key.startsWith('Page')?deck.clientHeight*.85:60;
 const target=e.key==='Home'?0:e.key==='End'?deck.scrollHeight:deck.scrollTop+(['ArrowDown','PageDown'].includes(e.key)?amount:-amount);
 deck.scrollTo({top:target,behavior:reduce.matches?'instant':'smooth'});
});render();