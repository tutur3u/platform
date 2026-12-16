export const priceStyles = `
.price{padding:0 0 clamp(56px,6vw,92px)}
.plans{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:14px;margin-top:clamp(26px,3vw,46px)}
.plan{background:var(--bg);border-radius:28px 28px 110px 110px;padding:24px 20px 34px;display:flex;flex-direction:column}
.plan h3{font-size:22px}
.amt strong{display:block;font-size:clamp(46px,4.5vw,64px);line-height:1;letter-spacing:-.05em;font-weight:900;margin-top:10px}
.amt small{font-size:15px}
.plan ul{display:grid;gap:7px;margin:16px 0 22px;font-size:15.5px;line-height:1.35}
.plan li{display:flex;gap:7px}
.plan li svg{width:19px;height:19px;flex:none;margin-top:1px}
.plan li path{stroke-width:2.6}

.extra{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:14px}
.extra article{display:flex;align-items:center;justify-content:space-between;gap:20px;background:var(--bg);border-radius:34px;padding:22px 24px 22px 28px}
.extra h3{font-size:24px;letter-spacing:-.02em}
.extra p{line-height:1.4}
.extra a{flex:none;white-space:normal;text-align:center;padding-block:10px}
.overline{display:inline-block;padding:.42em 1em;border-radius:99px;background:var(--yellow);font-size:1rem;font-weight:800;margin-bottom:18px}
.plan .availability{font-weight:700;line-height:1.3;font-size:.93rem;margin:auto 0 16px}
.plan .btn{margin-inline:auto;line-height:1.2;padding:10px 16px;text-align:center;white-space:normal;margin-top:0}
.compare summary{font-size:1.625rem;font-weight:800;padding-bottom:14px;cursor:pointer}
.compare{margin-top:42px}
.compare [role=region]{overflow:auto;overscroll-behavior-inline:contain;border-radius:var(--sheet);border:1px solid var(--border)}
.compare table{border-spacing:0;background:var(--surface);width:100%;font-variant-numeric:tabular-nums;font-size:1rem}
.compare th,.compare td{padding:14px clamp(14px,1.4vw,22px);text-align:right;border-bottom:1px solid var(--border)}
.compare th{font-weight:800;min-width:7rem}
.compare td{white-space:nowrap}
.compare th:first-child{text-align:left;position:sticky;left:0;background:var(--surface);box-shadow:1px 0 var(--border)}
.compare thead th,.compare thead th:first-child{background:var(--surface-sunken);vertical-align:bottom}
.compare tr:last-child>*{border:0}
.compare td[colspan]{text-align:left}
.compare p{max-width:84ch;color:var(--muted-foreground);margin-top:16px}

@media(max-width:1100px){.plans{grid-template-columns:repeat(6,minmax(0,1fr))}
.plan{grid-column:span 2}
.plan:nth-child(n+4){grid-column:span 3}
.extra article{flex-direction:column;align-items:start}}
@media(max-width:820px){.extra{grid-template-columns:1fr}}
@media(max-width:600px){
  .plans{grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px}
.plan,.plan:nth-child(n+4){grid-column:auto;padding:20px 15px 30px;border-radius:26px 26px 84px 84px}
.plan:first-child{grid-column:1/-1;display:grid;grid-template-columns:1fr 1.25fr;column-gap:14px;border-radius:26px 26px 90px 90px;padding-inline:22px}
.plan:first-child h3{grid-column:1}
.plan:first-child .amt{grid-column:1}
.plan:first-child ul{grid-area:1/2/4/3;margin:4px 0 18px}
.plan:first-child .btn{grid-column:1/-1}
.amt small{display:block;font-size:14px;line-height:1.25;margin-top:2px}
.plan ul{font-size:15px}
.plan .btn{padding:10px 12px;font-size:15px}
.extra article{flex-direction:column;align-items:stretch;border-radius:28px;padding:20px 22px;gap:14px}
  .plan .availability,.plan:first-child .availability{grid-column:1/-1}
  .compare th:first-child{max-width:7rem;overflow-wrap:anywhere;line-height:1.3}
  .plan ul{overflow-wrap:anywhere}
.plan li svg{width:15px;height:16px}
}
@media(max-width:355px){.plans{grid-template-columns:1fr}
.plan:first-child{display:flex}}
`;
