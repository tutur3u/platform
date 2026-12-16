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
    @keyframes walk{to{transform:translate(3.46px,-2px)}}
    #edufest .p{animation:walk linear both;animation-timeline:view();animation-range:entry 0 exit 100%}
    #edufest .w1,#edufest .w3{animation-direction:reverse}
  }
}
@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}*,*::before,*::after{transition:none!important;animation:none!important}}
@media(forced-colors:active){.cf{display:none}
.btn{border:2px solid}}
`;
