/**
 * Marks the top of the page for the bar, and plays each scene only while it is
 * in view. Without the script the bar stays visible and every scene is complete.
 */
export const liveScript = `(function(){
var root=document.documentElement;
function top(){root.toggleAttribute('data-top',scrollY<12)}
top();
addEventListener('scroll',top,{passive:true});
addEventListener('pageshow',top);
if(!('IntersectionObserver' in window))return;
root.dataset.live='';
addEventListener('DOMContentLoaded',function(){
var eye=new IntersectionObserver(function(seen){seen.forEach(function(e){
e.target.toggleAttribute('data-on',e.isIntersecting)})},{rootMargin:'-12% 0px'});
document.querySelectorAll('[data-scene]').forEach(function(scene){eye.observe(scene)});
});
document.addEventListener('focusin',function(e){
var step=e.target.closest('.step'),pin=step&&step.closest('.pin'),slot=step&&step.querySelector('.slot');
if(!slot||getComputedStyle(slot).opacity>.5)return;
var all=[].slice.call(pin.querySelectorAll('.step')),way=pin.offsetHeight-innerHeight;
scrollTo({top:pin.getBoundingClientRect().top+scrollY+way*[.1,.5,.9][all.indexOf(step)],behavior:'instant'});
});
})()`;

// Cloudflare's script deferral would run this after the first paint.
export const inline = (script: string) =>
  `<script data-cfasync="false">${script}</script>`;
