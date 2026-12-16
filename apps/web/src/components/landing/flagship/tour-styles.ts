export const tourStyles = `
/* one task, three steps */
.follow{padding:clamp(64px,7.4vw,112px) 0 clamp(56px,6.4vw,96px)}
h2{font-size:clamp(36px,4.9vw,70px);line-height:1;letter-spacing:-.035em}
.head{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1fr);gap:14px 64px;align-items:end}
.head p{font-size:clamp(17px,1.45vw,20px);line-height:1.45;max-width:32em}
.steps{position:relative;margin-top:clamp(28px,3.4vw,48px);view-timeline:--steps}
.steps ol{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:clamp(20px,2.4vw,34px)}
.track{position:absolute;left:0;right:0;top:20px;height:16px;border-radius:99px;background:var(--surface-sunken)}
.track i{position:absolute;inset:0;border-radius:99px;background:var(--u1);transform-origin:0 50%}
.track b{position:absolute;left:100%;top:50%;width:48px;height:48px;margin:-24px 0 0 -44px;border-radius:50%;background:var(--green);color:var(--green-ink);display:grid;place-items:center}
.track svg{width:30px;height:30px}
.track svg path{stroke-width:3}
.step{position:relative;display:grid;grid-template-rows:56px auto auto 1fr;align-content:start}
.step .n{width:56px;height:56px;border-radius:50%;display:grid;place-items:center;background:var(--u1);color:var(--u1t);font-weight:900;font-size:27px;box-shadow:0 0 0 8px var(--background)}
.step h3{font-size:clamp(23px,1.95vw,28px);line-height:1.12;letter-spacing:-.02em;margin-top:18px}
.step>p{color:var(--muted-foreground);margin:4px 0 18px;max-width:25em}
.tick{display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:6px 24px;margin-top:clamp(22px,2.4vw,34px);padding:16px 18px 16px 16px;border-radius:99px;background:var(--pink);position:relative;transition:background-color .3s}
.tick label{display:flex;align-items:center;gap:18px;cursor:pointer;font-weight:800;font-size:clamp(19px,2vw,28px);letter-spacing:-.02em;line-height:1.15}
.box{position:relative;width:56px;height:56px;flex:none;border-radius:20px;background:var(--surface);box-shadow:inset 0 0 0 3px var(--pink-ink);display:grid;place-items:center;transition:background-color .2s,box-shadow .2s}
.box>svg{width:38px;height:38px;color:var(--surface);opacity:0}
.box>svg path{stroke-width:3.4}
.tick label:hover .box>svg{opacity:.5;color:var(--pink-ink)}
.tick-label{background:linear-gradient(currentColor,currentColor) 0 54%/0 3px no-repeat;transition:background-size .35s var(--ease)}
.tick p{font-size:17px}
.tick .done{display:none;font-weight:700}
.follow:has(#tick:checked) .tick{background:var(--green)}.follow:has(#tick:checked) .tick label .box,.follow:has(#tick:checked) .tick label:hover .box{background:var(--green-ink);box-shadow:none}.follow:has(#tick:checked) .tick label .box>svg,.follow:has(#tick:checked) .tick label:hover .box>svg{opacity:1;color:var(--surface)}.follow:has(#tick:checked) .tick label .tick-label{background-size:100% 3px}
.follow:has(#tick:checked) .tick .todo{display:none}
.follow:has(#tick:checked) .tick .done{display:block}
.follow .after-review,.follow:has(#tick:checked) .before-review{display:none}
.follow:has(#tick:checked) .after-review{display:flex;align-items:center;gap:6px}
.follow .finished{color:var(--green-ink);font-weight:800}
.follow .finished svg{width:22px;height:22px}
.follow:has(#tick:checked) .d-chip.d-star summary b{text-decoration:line-through}
.follow:has(#tick:checked) .d-chip.d-star{background:var(--green)}
@media(min-width:821px){
  @supports(grid-template-rows:subgrid){
    .steps ol{grid-template-rows:56px auto auto 1fr;row-gap:0}
    .step{grid-row:span 4;grid-template-rows:subgrid}
  }
}
/* chapters */
.ch{position:relative;border-radius:var(--round);padding:clamp(48px,5.6vw,88px) 0;overflow:clip}
.ch+.ch{margin-top:clamp(12px,1.4vw,20px)}
.ch h2{font-size:clamp(46px,7vw,104px);line-height:.94;letter-spacing:-.045em}
.lead{font-size:clamp(17px,1.45vw,20px);line-height:1.45;max-width:29em}
.ch.you{background:var(--pink);padding-bottom:0}
.you .wrap{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,7fr);gap:32px;align-items:center;}
.you .lead{margin:18px 0 26px;max-width:22em}
.you .txt{padding-bottom:clamp(40px,5.6vw,88px)}
.ch.team{background:var(--blue)}
.bento{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:clamp(14px,1.6vw,22px);margin-top:clamp(28px,3.4vw,52px)}
.card{grid-column:span 12;display:flex;flex-direction:column;border-radius:clamp(28px,3vw,42px);background:var(--bg);overflow:hidden;min-height:clamp(440px,39vw,560px)}
.w7{grid-column:span 7}
.w5{grid-column:span 5}
.card .txt{padding:clamp(22px,2.2vw,32px) clamp(22px,2.4vw,34px) 0}
.card h3,.t3 h3{font-size:clamp(28px,2.8vw,40px);line-height:1;letter-spacing:-.035em}
.card .txt p{margin-top:8px;line-height:1.42;max-width:34em}
.card h3 em{font-style:normal;font-size:15px;letter-spacing:0;vertical-align:.45em;padding:5px 11px;border-radius:99px;background:var(--blue);color:var(--blue-ink)}
.office{height:auto;display:grid;grid-template-columns:minmax(0,3fr) minmax(0,9fr);gap:8px 20px;align-items:center}
.office .txt{padding-bottom:28px}
.card .slot{margin-top:auto;padding:12px clamp(14px,1.6vw,26px) 24px}
.office .slot{margin:auto 0;padding:24px}
.ch.world{background:var(--green);padding-bottom:clamp(20px,3vw,44px)}
.hero2{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,8fr);gap:16px 32px;align-items:center}
.world .lead{margin:18px 0 26px;max-width:23em}
.trio{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:clamp(14px,1.6vw,22px);margin-top:clamp(16px,2vw,28px)}
.t3{border-radius:clamp(26px,2.8vw,38px);padding:clamp(22px,2.2vw,30px);background:var(--bg);min-height:330px;display:flex;flex-direction:column;overflow:hidden;transition:translate .3s cubic-bezier(.3,1.5,.5,1)}
.t3:hover{translate:0 -5px}
.t3:focus-visible{border-radius:38px}
.t3 p{margin-top:8px;line-height:1.42}
.t3 .art{margin-top:auto}
@media(max-width:1100px){.office{grid-template-columns:1fr}
.office .txt{padding-bottom:0}}
@media(max-width:820px){
  .head,.line .head,.hero2,.trio{grid-template-columns:1fr}
  .track{display:none}
.steps ol{grid-template-columns:minmax(0,1fr);gap:40px}
.step+.step::before{content:"";position:absolute;left:22px;top:-40px;width:12px;height:40px;background:var(--u1);transform-origin:50% 0}
.step{grid-template-columns:56px 1fr;grid-template-rows:auto auto auto;column-gap:16px}
.step .n{grid-row:1/3;box-shadow:none}
.step h3{margin:0;align-self:end}
.step>p{margin:2px 0 14px}
.step:has(h3) h3{align-self:center}
.step .slot{grid-column:1/-1;min-height:0}
.tick{grid-template-columns:minmax(0,1fr);border-radius:34px;gap:10px}
.tick .btn{justify-self:stretch}
  .w5,.w7{grid-column:span 12}
.card{min-height:0}
  .you .wrap{grid-template-columns:1fr;gap:28px}
.you .txt{padding:0}
  .t3{min-height:0;gap:18px}
}
@media(max-width:600px){
  .tick .btn{white-space:normal;text-align:center;padding:10px;line-height:1.25}
  .office .slot{padding:16px}
}
.world .hall{width:100%}
.trio .art{margin-top:auto;padding-top:24px}
.u [data-demo=hero-you].slot,.u [data-demo=hero-team].slot{width:97%}
[data-demo^=step-].slot{grid-column:1/-1;display:grid;align-items:stretch}[data-demo^=step-]>.td{min-height:clamp(290px,27.6vw,392px)}
.you .wrap{max-height:none}.you .wrap [data-demo=phones]{padding-bottom:44px}
.bento [data-demo=tasks],.bento [data-demo=mira],.bento [data-demo=finance]{padding:16px clamp(22px,2.4vw,34px) clamp(22px,2.4vw,34px);margin-top:auto}.bento [data-demo=meet]{padding:16px clamp(16px,1.8vw,26px) clamp(16px,1.8vw,26px);margin-top:auto}
.bento [data-demo=mira] .td-mira{background:none;box-shadow:none;padding:0}
.bento [data-demo=office]{padding:clamp(20px,2.4vw,32px) clamp(20px,2.4vw,32px) clamp(20px,2.4vw,32px) 0}
.office [data-demo=drive]{overflow:visible;margin-top:24px;max-width:330px}.office .td-drive{--td-folder:var(--pop-b)}
@media(max-width:1100px){.bento [data-demo=office]{padding-left:clamp(20px,2.4vw,32px);padding-top:8px}}
@media(max-width:820px){.bento [data-demo=office]{padding-right:0}}
@media(max-width:600px){.you .wrap [data-demo=phones]{margin-bottom:-12px}}
@media(min-width:601px) and (max-width:1100px){.office .txt{display:grid;grid-template-columns:minmax(0,1fr) 300px;column-gap:24px;align-content:start}.office [data-demo=drive]{grid-area:1/2/span 4;margin-top:-34px}}

.u>.in .td{pointer-events:auto}
.td-world .sh{fill:var(--scrim)}
.td .d-row:focus-visible{outline-offset:0}
.u [data-demo=hero-team].slot{top:14px;bottom:auto}
.u [data-demo=hero-you].slot{top:16px;bottom:auto}
.u .td-hm .d-scr{min-height:calc(var(--h) + 48px)}
.u .td-cal{--row:clamp(17px,calc((var(--h) - var(--t) - 28px)/13),24px);min-height:calc(var(--h) + 48px)}
@container (max-width:189px){
.td-hm .d-need{display:none}
.td-hm .d-ask span{display:inline;font-size:13px}
.td-hm .d-res{display:block}

.td-hm header{justify-content:center}
.td-hm .d-ask{text-align:center}
}
@container (max-width:122px){.td-hm .d-ask span,.td-hm .d-res{display:none}}
@container (max-width:100px){
.td-hm header{gap:0}
.td-hm .d-mk{display:none}
.td-hm .d-ask{font-size:13px}
.td-hm .td-go{padding:0;font-size:12px}
.td-hm .td-go .d-tick{display:none}
}
@container (max-width:285px){.td-cal .d-ev{font-size:11px;padding:3px 2px;overflow-wrap:anywhere}
.td-cal .d-days span{font-size:11px;gap:2px}}
@media(min-width:601px) and (max-width:820px){
.us{grid-template-columns:1fr 1fr;--t:44px;--h:390px;row-gap:52px}
.u.a{grid-area:1/1}.u.b{grid-area:1/2}
.u.c{grid-area:2/1/3/3;--h:354px}
.u.c .slot{width:100%;max-width:580px}
}
@media(min-width:1101px) and (max-width:1380px){.office .txt{padding-right:4px}}
.office [data-demo=drive]{padding:0;margin:32px auto 0}
.td-drive .d-fo b{white-space:normal;overflow-wrap:anywhere;line-height:1.12}
@container (max-width:312px){
.td-drive .d-fo{flex-direction:column;justify-content:center;align-items:flex-start;gap:8px}
.td-drive .d-fo small{text-align:left}
.td-drive .d-f{width:38%;margin-inline:-11%;height:118px;font-size:13px;padding:9px}
}
.td-sheets .d-wk{flex-wrap:wrap}
@container (max-width:310px){.td-sheets .d-wk legend{width:100%}}
@container (max-width:245px){.td-docs header{flex-wrap:wrap}}
`;
