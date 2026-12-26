/**
 * Runs before the hero paints. The server picks the platform from the user
 * agent; this corrects what the user agent hides, following `refinePlatform`:
 * iPadOS calls itself a Mac, and client hints can name an unknown system.
 */
export const refineScript = `(function(){
var main=document.currentScript.parentElement,picks=JSON.parse(main.dataset.refine),seen=main.dataset.detected;
var hint=((navigator.userAgentData||{}).platform||'').toLowerCase();
var next=seen==='macos'?(navigator.maxTouchPoints>1?'ios':seen):seen==='web'&&Object.hasOwn(picks,hint)?hint:seen;
if(next===seen)return;
main.dataset.primary=picks[next];
main.dataset.device=next==='ios'||next==='android'?'mobile':'desktop';
})()`;

/** Copies a command and reports the result to screen readers and on screen. */
export const copyScript = `document.addEventListener('click',async function(event){
var button=event.target.closest('[data-copy]');
if(!button)return;
var box=button.parentElement,status=box.querySelector('[role=status]'),state='failed';
try{await navigator.clipboard.writeText(button.dataset.copy);state='copied'}catch{}
box.dataset.state=state;
status.textContent=button.dataset[state];
clearTimeout(box.timer);
if(state==='copied')box.timer=setTimeout(function(){delete box.dataset.state;status.textContent=''},2000);
})`;

/**
 * Opens the fold a link leads into. Some browsers don't do that themselves,
 * and a second click on the same link does not change the address.
 */
export const openScript = `(function(){
function open(){
var target=document.getElementById(location.hash.slice(1)),fold=target&&target.closest('.dl-fold');
if(!fold||fold.open)return;
fold.open=true;
target.scrollIntoView();
target.focus();
}
addEventListener('hashchange',open);
document.addEventListener('click',function(event){
var link=event.target.closest('a[href^="#"]');
if(link&&link.hash===location.hash)open();
});
open();
})()`;

// Cloudflare's script deferral would run the correction after the first paint.
export const inline = (script: string) =>
  `<script data-cfasync="false">${script}</script>`;
