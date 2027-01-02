/** The three shapes come alive when the page opens, then keep living quietly. */
export const openingStyles = `
:root{--spring:linear(0,.009,.035 2.1%,.141,.281 6.7%,.723 12.9%,.938 16.7%,1.017,1.077,1.121,1.149 24.3%,1.159,1.163,1.161,1.154 29.9%,1.129 32.8%,1.051 39.6%,1.017 43.1%,.991,.977 51%,.974 53.8%,.975 57.1%,.997 69.8%,1.003 76.9%,1.004 83.8%,1)}
.ground{position:relative}
.ground .hall{display:block}
.ground .me{position:absolute;inset:0;pointer-events:none}
.crowd{position:absolute;inset:0;pointer-events:none}
.crowd i{position:absolute;width:2.206%;height:7.28%}
.crowd svg{width:100%;height:100%;overflow:visible}
.crowd :is(rect,circle){fill:light-dark(var(--s),var(--k))}
h1 .name{white-space:nowrap}h1 .name>span{display:inline-block}
.h1{color:light-dark(var(--pink-ink),var(--u1))}.h2{color:light-dark(var(--blue-ink),var(--u2))}.h3{color:light-dark(var(--green-ink),var(--u3))}
.words{align-items:center}.words .btn{justify-self:start}
.d-line{display:none}
@media(prefers-reduced-motion:no-preference){
  [data-live] [data-scene]:not([data-on]) :is(*,::before,::after){animation-play-state:paused!important}
  @keyframes hop1{0%{transform:none}35%{transform:translateY(-.13em) rotate(-1.5deg)}100%{transform:none}}
  h1 .name>span{animation:hop1 .7s var(--ease) calc(.18s + var(--n,0)*.13s)}
  .h2{--n:1}.h3{--n:2}
  /* the shapes rise, and what they hold slides into them */
  @keyframes rise{from{transform:translateY(calc(var(--h)*.72))}}
  @keyframes plunge{from{transform:translateY(-34%);opacity:0}}
  .us .u{animation:rise 1s var(--spring) both}
  .us .u.b{animation-delay:.1s}.us .u.c{animation-delay:.2s}
  .us .u .slot{animation:plunge .7s var(--ease) .34s both}
  .us .u.b .slot{animation-delay:.46s}
  .us .u.c .slot{animation-delay:.5s}
  /* the day fills up */
  @keyframes put{from{transform:translateY(-22px) scale(.72);opacity:0}}
  .us .d-need li{animation:put .5s var(--spring) both;animation-delay:calc(.75s + var(--n,0)*.11s)}
  .us .d-need li:nth-child(2){--n:1}.us .d-need li:nth-child(3){--n:2}
  .us .td-cal .d-ev:not(.d-pink){animation:put .55s var(--spring) both;animation-delay:calc(.62s + var(--c)*.09s + var(--r)*.055s)}
  @keyframes breathe{50%{transform:scale(1.05)}}
  .us:not(:has(.d-k-block:checked)) .d-slot .d-free{animation:breathe 2.4s ease-in-out 1.8s 6}
  @keyframes nudge{0%,86%,100%{transform:none}90%{transform:scale(1.045)}94%{transform:scale(.985)}}
  .us .td-hm .td-go:not(:has(:checked)){animation:nudge 5s ease-in-out 1.2s 3}
  /* now moves down the day */
  .us .d-line{display:block;z-index:-1;height:100%;pointer-events:none;animation:now 26s linear 1.6s infinite both}
  .us .d-grid{isolation:isolate}
  .d-line::before{content:"";display:block;height:3px;border-radius:9px;background:var(--red-ink)}
  .d-line::after{content:"";display:block;width:11px;height:11px;margin:-7px 0 0 -5px;border-radius:50%;background:var(--red-ink)}
  @container (max-width:245px){.us .d-line{display:none}}
  @keyframes now{from{transform:translateY(2%);opacity:0}4%,94%{opacity:1}to{transform:translateY(90%);opacity:0}}
  /* the world is built row by row, then people arrive */
  @keyframes build{from{transform:translateY(-7px);opacity:0}}
  .lane{animation:build .6s var(--spring) both;animation-delay:calc(.85s + var(--i)*.1s)}
  @keyframes arrive{from{opacity:0}}
  .crowd{animation:arrive .5s linear 1.35s both}
  @keyframes stroll{0%,3%,97%,100%{transform:none}47%,53%{transform:translate(var(--x),var(--y))}}
  @keyframes bob{to{transform:translateY(-9%)}}
  .crowd i{animation:stroll var(--pace) linear var(--w) infinite}
  .crowd svg{animation:bob .27s ease-out infinite alternate}
}
@media(forced-colors:active){.crowd i{forced-color-adjust:none}}
`;
