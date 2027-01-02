export const motion = `
.cf{position:absolute;left:50%;top:50%;width:0;height:0;pointer-events:none;z-index:8}
.cf i{position:absolute;left:-5px;top:-7px;width:10px;height:14px;border-radius:3px;background:var(--c);opacity:0}
.cf i:nth-child(3n){height:10px;border-radius:50%}
.cf i:nth-child(4n){width:7px;height:18px}
@media(prefers-reduced-motion:no-preference){
  @view-transition{navigation:auto}
  @keyframes burst{0%{opacity:1;transform:scale(.3)}12%{opacity:1}55%{opacity:1;transform:translate(var(--x),var(--y)) rotate(var(--r))}100%{opacity:0;transform:translate(calc(var(--x)*1.12),calc(var(--y) + 150px)) rotate(calc(var(--r)*1.7))}}
.pop:hover .cf i,.pop:focus-visible .cf i,.follow:has(#tick:checked) .tick label .cf i{animation:burst 1.1s cubic-bezier(.15,.7,.4,1) var(--w) both}
.follow:has(#tick:checked) .tick label .box{animation:boing .5s cubic-bezier(.3,1.5,.5,1)}@keyframes boing{30%{transform:scale(.8) rotate(-8deg)}60%{transform:scale(1.15) rotate(6deg)}}
  @supports(animation-timeline:view()){
    @keyframes fill{from{transform:scaleX(.02)}}@keyframes ride{from{left:56px}}@keyframes on{from{background:var(--surface-sunken);color:var(--muted-foreground)}}@keyframes mark{from{clip-path:inset(-4px 100% -4px -4px)}to{clip-path:inset(-4px)}}@keyframes grow{from{transform:scaleY(0)}}
.track i,.track b,.step .n,.step .hit{animation:fill linear both;animation-timeline:--steps;animation-range:cover 22% cover 60%}
.track b{animation-name:ride}
.step .n{animation-name:on}
.step .hit{animation-name:mark}
.s1 .n{animation:none}
.s1 .hit{animation-range:cover 22% cover 30%}
.s2 .n{animation-range:cover 33% cover 36%}
.s2 .hit{animation-range:cover 36% cover 43%}
.s3 .n{animation-range:cover 46% cover 49%}
.s3 .hit{animation-range:cover 49% cover 56%}
    @keyframes up{from{transform:translateY(var(--d,48px))}}
    .trio .art,.fan>*,.card .slot{animation:up linear both;animation-timeline:view();animation-range:entry 0 cover 22%}
    .giant i,.giant span{animation:hop linear both;animation-timeline:view();animation-range:entry 0 entry 100%}@keyframes hop{from{transform:translateY(.4em)}}
.giant i:nth-of-type(1){animation-range:entry 10% entry 103%}
.giant i:nth-of-type(2){animation-range:entry 25% entry 108%}
.giant i:nth-of-type(3){animation-range:entry 40% entry 112%}
@media(max-width:820px){.step .n,.hit{animation-timeline:view()!important;animation-range:entry 60% cover 40%!important}
.step+.step::before{animation:grow linear both;animation-timeline:view();animation-range:entry 20% cover 30%}}
  }
}
@media(prefers-reduced-motion:no-preference){
  /* a group of plans is dealt, then its jars fill */
  @keyframes deal{from{transform:translateY(54px) rotate(var(--lean,-4deg)) scale(.94);opacity:0}}
  @keyframes pourin{from{transform:translateY(-170px);opacity:0}30%{opacity:1}}
  .price:has([value=personal]:checked) .personal,.price:has([value=professional]:checked) .professional,.price:has([value=business]:checked) .plans.business{--deal:deal;--pour:pourin}
  .plans .plan{animation:var(--deal,none) .62s var(--spring) both;animation-delay:calc(var(--n,0)*70ms)}
  .plan:nth-child(2){--n:1;--lean:2deg}.plan:nth-child(3){--n:2;--lean:5deg}
  .jar:not(.flow) .balls g{animation:var(--pour,none) .62s cubic-bezier(.5,0,.75,1) both;animation-delay:calc(.22s + var(--n,0)*70ms + var(--i)*55ms)}
  .tray i{animation:var(--pour,none) .6s var(--spring) both;animation-delay:calc(.5s - var(--i)*50ms)}
  .slab{animation:var(--pour,none) .6s var(--spring) both;animation-delay:calc(.35s + var(--i)*120ms)}
  @keyframes use{0%{transform:translateY(-130px);opacity:0}10%{opacity:1}26%,70%{transform:none;opacity:1}88%,100%{transform:translateY(34px);opacity:0}}
  .flow .balls path{animation:use 5.2s cubic-bezier(.45,0,.6,1) calc(var(--i)*1.1s - 2s) infinite both}
  @keyframes blink{50%{opacity:.25}}
  .own .led{animation:blink 1.6s ease-in-out calc(var(--i)*.4s) infinite}
}
@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}*,*::before,*::after{transition:none!important;animation:none!important}}
@media(forced-colors:active){.cf{display:none}
.btn{border:2px solid}}
`;
