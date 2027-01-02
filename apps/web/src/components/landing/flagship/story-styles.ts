/**
 * On wide screens the task story holds still while the page scrolls: one large u
 * fills behind it and each step takes the place of the one before. Everywhere
 * else the steps stay below each other.
 */
export const storyStyles = `
.way{display:none}
@media(min-width:1101px) and (min-height:660px) and (prefers-reduced-motion:no-preference){
@supports(animation-timeline:view()){
  .follow{padding-top:0}
  .pin{height:330vh;view-timeline:--story}
  .pin>.wrap{position:sticky;top:0;height:100vh;height:100svh;display:grid;grid-template-columns:minmax(0,1fr)}
  .pin .head{grid-area:1/1;align-self:start;grid-template-columns:minmax(0,38%);gap:16px;padding-top:clamp(108px,17vh,190px)}
  .pin .head p{color:var(--muted-foreground)}
  .pin .steps{grid-area:1/1;margin:0;view-timeline:none}
  .pin .track{display:none}
  .pin .way{display:block;position:absolute;right:0;top:calc(50% + 34px);translate:0 -50%;width:57.5%;max-height:calc(100vh - 130px);overflow:visible}
  .way path{fill:none;stroke:var(--surface-sunken);stroke-width:88;stroke-linecap:round}
  .way .go{stroke:var(--u1);stroke-dasharray:1 2;animation:pour linear both;animation-timeline:--story;animation-range:contain 0% contain 94%}
  @keyframes pour{from{stroke-dashoffset:.97}to{stroke-dashoffset:0}}
  .ride{offset-path:path("M44 44V286a230 230 0 0 0 230 230H486a230 230 0 0 0 230-230V44");offset-rotate:0deg;animation:ride2 linear both;animation-timeline:--story;animation-range:contain 0% contain 94%}
  @keyframes ride2{from{offset-distance:3%}to{offset-distance:100%}}
  .ride circle{fill:var(--surface)}.ride g circle{fill:var(--green)}.ride use{--k:var(--pink-pastel);--s:var(--pink-deep)}
  .end-of-way{animation:finish linear both;animation-timeline:--story;animation-range:contain 86% contain 95%}
  @keyframes finish{from{transform:scale(.2);opacity:0}60%{transform:scale(1.25);opacity:1}}
  .way .ride path{stroke:var(--green-ink);stroke-width:7;stroke-linejoin:round}
  .pin .steps>ol{position:absolute;inset:0;display:block}
  .pin .step{position:absolute;inset:0;display:grid;grid-template:1fr auto auto 1fr/38% 57.5%;justify-content:space-between;align-content:center;pointer-events:none}
  .pin .step .n{display:none}
  .pin .step h3{grid-area:2/1;font-size:clamp(28px,2.7vw,38px);margin:clamp(150px,25vh,250px) 0 0}
  .pin .step>p{grid-area:3/1;font-size:clamp(17px,1.45vw,20px);margin:8px 0 0}
  .pin .step .slot{grid-area:1/2/-1/3;place-self:center;width:min(76%,600px);padding-top:34px}
  .pin .step .slot>.td{min-height:0}
  .pin .step>*{animation:linear both;animation-timeline:--story;animation-range:contain 0% contain 100%}
  .pin .s1>*{animation-name:leave}.pin .s2>*{animation-name:pass}.pin .s3>*{animation-name:stay}
  .pin .step{--in:translateY(46px);--out:translateY(-46px)}
  .pin .step .slot{--in:translateY(62vh) rotate(7deg);--out:translateY(-58vh) rotate(-6deg)}
  @keyframes leave{0%,27%{opacity:1;transform:none;pointer-events:auto}33%{opacity:0}37%,100%{opacity:0;transform:var(--out);pointer-events:none}}
  @keyframes pass{0%,27%{opacity:0;transform:var(--in);pointer-events:none}31%{opacity:0}37%,62%{opacity:1;transform:none;pointer-events:auto}68%{opacity:0}72%,100%{opacity:0;transform:var(--out);pointer-events:none}}
  @keyframes stay{0%,62%{opacity:0;transform:var(--in);pointer-events:none}66%{opacity:0}72%,100%{opacity:1;transform:none;pointer-events:auto}}
  /* the task itself lands a moment after its card */
  @keyframes land{0%,36%{transform:translate(-46%,-130%) rotate(-10deg) scale(1.12)}45%,100%{transform:none}}
  .pin .td-home .d-star{z-index:3;animation:land linear both;animation-timeline:--story;animation-range:contain 0% contain 100%}
  @keyframes gap{0%,72%{transform:scale(.5)}80%,100%{transform:none}}
  .pin .td-day .d-gap{animation:gap linear both;animation-timeline:--story;animation-range:contain 0% contain 100%}
}}
@media(max-width:1100px) and (prefers-reduced-motion:no-preference){
@supports(animation-timeline:view()){
  @keyframes tilt{from{transform:translateY(70px) rotate(4deg);opacity:.2}}
  .step .slot{animation:tilt linear both;animation-timeline:view();animation-range:entry 0% entry 62%}
  @keyframes drop{from{transform:translate(-18%,-90%) rotate(-7deg)}}
  .td-home .d-star{z-index:3;animation:drop linear both;animation-timeline:view();animation-range:entry 60% cover 42%}
}}
`;
