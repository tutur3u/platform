export const priceStyles = `
.price{padding:0 0 clamp(56px,6vw,92px)}
.overline{display:inline-block;padding:.42em 1em;border-radius:99px;background:var(--yellow);font-size:1rem;font-weight:800;margin-bottom:18px}
/* who the plans are for */
.switch{position:relative;display:grid;grid-template-columns:repeat(3,1fr);width:min(100%,560px);padding:5px;margin:0;justify-self:end;border:0;border-radius:99px;background:var(--surface-sunken)}
.switch::before{content:"";position:absolute;inset:5px auto 5px 5px;width:calc((100% - 10px)/3);border-radius:99px;background:var(--primary);transition:translate .5s var(--spring)}
.switch:has([value=professional]:checked)::before{translate:100% 0}
.switch:has([value=business]:checked)::before{translate:200% 0}
.switch label{position:relative;cursor:pointer}
.switch input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}
.switch span{position:relative;display:grid;place-items:center;min-height:52px;padding:0 8px;border-radius:99px;font-size:clamp(14px,1.35vw,18px);font-weight:800;line-height:1.1;text-align:center;pointer-events:none;transition:color .25s}
.switch :checked+span{color:var(--primary-foreground)}
.switch :focus-visible+span{outline:3px solid var(--ring);outline-offset:3px}
/* The three groups share one place, so switching never moves the page. */
.price .note{margin:18px 0 0}
.deck{display:grid;margin-top:clamp(20px,2vw,30px)}
.plans{grid-area:1/1;display:grid;grid-template-columns:repeat(6,minmax(0,1fr));grid-template-rows:1fr auto;gap:14px;visibility:hidden}
.price:has([value=personal]:checked) .personal,.price:has([value=professional]:checked) .professional,.price:has([value=business]:checked) .plans.business{visibility:visible}
.plan{grid-column:span 2;display:grid;grid-template:auto auto 1fr auto auto/minmax(0,1fr) clamp(116px,12.4vw,178px);column-gap:12px;align-items:start;padding:28px 26px 30px 30px;border-radius:38px 38px clamp(70px,8vw,120px) 38px;background:var(--bg)}
.professional .plan{grid-column:span 3;grid-template-columns:minmax(0,1fr) clamp(116px,19vw,250px)}
.plan-name{display:flex;align-items:center;flex-wrap:wrap;gap:4px 10px}
.plan-name span{background:var(--surface);font-size:13px;border-radius:99px;padding:3px 10px;font-weight:800}
.featured{box-shadow:inset 0 0 0 3px var(--pink-ink)}
.plan h3{font-size:25px;line-height:1.15;letter-spacing:-.02em}
.amt strong{display:block;font-size:clamp(54px,5.2vw,78px);line-height:1;letter-spacing:-.05em;font-weight:900;margin-top:8px}
.amt small{font-size:16px;font-weight:600}
.amt .next,.holds .next{display:block;font-size:16px;line-height:1.2;font-weight:700}.amt .next{margin-top:6px}.holds .next{margin-bottom:4px}
.plan ul{display:grid;gap:8px;margin:18px 0 20px;font-size:16px;line-height:1.35}
.plan li{display:flex;gap:8px}
.plan li svg{width:19px;height:19px;flex:none;margin-top:1px}
.plan li path{stroke-width:2.6}
.plan>.availability{grid-column:1/-1;font-weight:700;line-height:1.3;font-size:15px;margin-bottom:12px}
.plan>.btn{grid-column:1/-1;justify-self:start;line-height:1.2;padding:10px 24px;text-align:center;white-space:normal}
.scale{grid-column:1/-1;font-size:15px;color:var(--muted-foreground);padding-left:6px}
.plans.business h3{font-size:clamp(25px,2.3vw,34px);letter-spacing:-.03em}
/* A u full of balls, under the amount they stand for */
.holds,.plan>.jar{grid-area:1/2/4/3;align-self:center}
.holds p{text-align:center;font-size:15px;font-weight:700;line-height:1.2;margin-bottom:14px}
.holds strong{display:block;font-size:clamp(23px,2vw,30px);letter-spacing:-.03em;font-weight:900}
.professional .holds strong{font-size:clamp(23px,3vw,44px)}
/* Balls come out from under the amount, so they never cross other text. */
.holds .jar{clip-path:inset(-8px -8px 0)}
.jar{display:block;width:100%;height:auto;overflow:visible}
.jar .glass{fill:none;stroke:light-dark(color-mix(in srgb,var(--surface) 78%,transparent),color-mix(in srgb,var(--foreground) 15%,transparent));stroke-width:14;stroke-linecap:round}
.jar .balls path{fill:none;stroke-width:6.6;stroke-linecap:round;stroke-dasharray:0 14.4}
${['pink', 'blue', 'yellow', 'green']
  .map(
    (hue) =>
      `.b-${hue}{stroke:light-dark(color-mix(in oklab,var(--${hue}-pastel),var(--${hue}-deep) 27%),var(--${hue}-ink))}`
  )
  .join('')}
.flow .balls path{stroke-width:15;stroke-dasharray:none}
.own .slab{--k:var(--purple-pastel);--s:var(--purple-deep)}
.own .blue{--k:var(--blue-pastel);--s:var(--blue-deep)}
.own .pink{--k:var(--pink-pastel);--s:var(--pink-deep)}
.own .t{fill:var(--k)}.own .l{fill:color-mix(in oklab,var(--k),var(--s) 26%)}.own .r{fill:color-mix(in oklab,var(--k),var(--s) 48%)}
.own .led{fill:none;stroke:var(--k);stroke-width:3;stroke-linecap:round}
.tray{position:relative}.tray>svg{width:100%;overflow:visible}
.tray>div{position:absolute;inset:0 21% 23% 20%;display:grid;grid-template-columns:repeat(2,1fr);align-content:end;gap:6%}
.tray .ico{width:100%;height:auto}
/* comparison */
.compare .swipe{display:none}
.compare{margin-top:30px}
.compare [role=region]{overflow:auto;overscroll-behavior-inline:contain;border-radius:var(--sheet);border:1px solid var(--border)}
.compare table{border-spacing:0;background:var(--surface);width:100%;font-variant-numeric:tabular-nums;font-size:1rem}
.compare th,.compare td{padding:14px clamp(14px,1.4vw,22px);text-align:right;border-bottom:1px solid var(--border)}
.compare th small{display:block;font-size:14px;font-weight:600;line-height:1.25;margin-top:4px}
.compare th{font-weight:800;min-width:7rem}
.compare td{white-space:nowrap}
.compare th:first-child{text-align:left;position:sticky;left:0;background:var(--surface);box-shadow:1px 0 var(--border)}
.compare thead th,.compare thead th:first-child{background:var(--surface-sunken);vertical-align:bottom}
.compare tr:last-child>*{border:0}
.compare td[colspan]{text-align:left}
.compare p{max-width:84ch;color:var(--muted-foreground);margin-top:16px}

@media(min-width:1101px){.personal:has(.next) .amt:not(:has(.next))::after{content:"";display:block;height:25px}}
@media(max-width:1100px){
  .personal .plan{grid-column:span 3}.personal .plan:first-child{grid-column:1/-1}
  .plans.business .plan{grid-column:span 3}.plans.business .lead-plan{grid-column:1/-1}
}
@media(max-width:820px){.switch{justify-self:start;margin-top:10px}.compare .swipe{display:flex;align-items:center;gap:8px;margin:0 0 12px}}
@media(max-width:700px){
  .plans{display:none;grid-template-columns:minmax(0,1fr);grid-template-rows:none;gap:12px}
  .price:has([value=personal]:checked) .personal,.price:has([value=professional]:checked) .professional,.price:has([value=business]:checked) .plans.business{display:grid}
  .deck .plans .plan{grid-column:auto;grid-template-columns:minmax(0,1fr) 118px;padding:22px 20px 24px 24px;border-radius:32px 32px 72px 32px}
  .plan ul{margin:12px 0 14px}
  .amt strong{font-size:56px}
  .compare th:first-child{max-width:7rem;overflow-wrap:anywhere;line-height:1.3}
}
@media(max-width:360px){.deck .plans .plan{grid-template-columns:minmax(0,1fr) 92px;column-gap:8px;padding-left:20px}.holds strong{font-size:19px}.plan li svg{display:none}}
@media(forced-colors:active){.switch :checked+span{outline:3px solid Highlight}.jar{forced-color-adjust:none}}
`;
