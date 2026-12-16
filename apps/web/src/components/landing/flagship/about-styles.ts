export const aboutStyles = `
.ico .tile{fill:var(--surface);stroke:var(--border)}
.line{padding:clamp(64px,7vw,108px) 0 clamp(52px,5.6vw,84px)}
@media(min-width:821px){.line .head{grid-template-columns:1fr auto}}
.line .link{justify-self:start}
.directory summary,.compare summary{display:flex;align-items:center;justify-content:space-between;gap:14px;background:var(--surface-sunken);border-radius:26px;padding:16px 22px;font-size:clamp(18px,2vw,24px);font-weight:800;cursor:pointer;line-height:1.25}
.directory{margin-top:20px}
.directory summary::-webkit-details-marker,.compare summary::-webkit-details-marker{display:none}
:is(.directory,.compare)>summary::after{content:"+";width:32px;height:32px;flex:none;border-radius:50%;display:grid;place-items:center;background:var(--primary);color:var(--primary-foreground);font-size:24px;line-height:1}
:is(.directory,.compare)[open]>summary::after{content:"−"}
.compare[open]>summary{margin-bottom:16px}
.fams{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:24px;margin-top:clamp(24px,2.8vw,42px)}
.fcol{display:grid;gap:18px;align-content:space-between}
.fams h3{font-size:17px;padding:0 0 8px 8px}
.fams li a,.staff p{display:flex;align-items:center;gap:12px;min-height:56px;padding:5px 8px;border-radius:18px;transition:background-color .12s}
.fams li a:hover{background:var(--accent)}
.fams .ico{width:42px;height:42px;flex:none;transition:rotate .25s cubic-bezier(.3,1.5,.5,1)}
.fams li a:hover .ico{rotate:-8deg}
.fams b{display:block;font-size:17px;font-weight:800;line-height:1.2}
.fams small{display:block;font-size:14px;line-height:1.3;color:var(--muted-foreground)}
.staff{background:var(--surface-sunken);border-radius:22px;padding:14px 8px 8px}
.staff p{align-items:flex-start;gap:8px;padding-inline:0}
.staff .ico{width:34px;height:34px}
.staff b{font-size:16px}
.open{background:var(--midnight);color:var(--paper);border-radius:var(--round);padding:clamp(48px,5.4vw,84px) 0 clamp(36px,4vw,60px)}
.open :focus-visible{outline-color:var(--lemon)}
.oh{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:end;gap:20px 40px}
.oh h2{max-width:11em}
.open dl{display:grid;grid-template-columns:repeat(3,auto);justify-content:space-between;gap:20px 40px;margin-top:clamp(26px,3vw,44px)}
.open dt{font-size:clamp(32px,3.5vw,50px);font-weight:800;letter-spacing:-.04em;line-height:1.05}
.open dd{margin:2px 0 0;opacity:.85}
.k{color:var(--lemon)}
.k2{color:var(--rose)}
.k3{color:var(--lime)}
.pt{display:grid;grid-template-columns:auto 1fr;gap:8px 34px;align-items:start;margin-top:clamp(26px,3vw,44px);padding-top:22px;border-top:2px solid color-mix(in srgb,currentColor 16%,transparent)}
.pt h3{font-size:19px;line-height:32px}
.pt ul{display:flex;flex-wrap:wrap;gap:0 22px;font-weight:600;font-size:16px;line-height:32px}
.pt .link{min-height:32px}
.end{background:var(--stage);border-radius:var(--round) var(--round) 0 0;margin-top:clamp(12px,1.4vw,20px);padding:clamp(52px,6vw,92px) 0 0;overflow:clip;text-align:center}
.end .btn{margin-top:24px}
.doors{display:flex;flex-wrap:wrap;justify-content:center;gap:10px;margin-top:26px}
.doors a{display:flex;align-items:center;gap:.35em;min-height:48px;padding:0 20px;border-radius:99px;background:color-mix(in srgb,var(--surface) 56%,transparent);font-size:16px;transition:background-color .12s}
.doors a:hover{background:var(--surface)}
.giant{font-weight:900;font-size:23.6vw;line-height:.8;letter-spacing:-.055em;white-space:nowrap;margin:.16em -.04em -.075em;display:flex;justify-content:center}
.giant i{font-style:normal}
.giant i:nth-of-type(1){color:var(--pink-ink)}
.giant i:nth-of-type(2){color:var(--blue-ink)}
.giant i:nth-of-type(3){color:var(--green-ink)}
footer{padding:30px 0 40px;font-size:15px}footer .wrap{display:flex;flex-wrap:wrap;gap:2px 24px;align-items:center}footer a{min-height:44px;display:flex;align-items:center;font-weight:600}footer p{flex-basis:100%;color:var(--muted-foreground);max-width:62em;margin-top:6px}
footer nav{display:flex;align-items:center;flex-wrap:wrap;gap:0 24px}
footer .wrap{justify-content:space-between}
@media(max-width:1100px){.fams{grid-template-columns:repeat(3,minmax(0,1fr))}
.fcol{align-content:start}}
@media(max-width:820px){.open dl{grid-template-columns:minmax(0,1fr)}
.pt{grid-template-columns:minmax(0,1fr)}
.pt .link{min-height:44px}}
@media(max-width:600px){
.fams{grid-template-columns:repeat(2,minmax(0,1fr));gap:22px 10px}
.fcol:last-child{display:contents}
.fams small{display:none}
.fams li a{min-height:48px;padding:3px 6px;gap:10px}
.fams .ico{width:38px;height:38px}
.fams h3{font-size:16px;padding:0 0 4px 6px}
.staff small{display:block}
.staff p{gap:8px}.staff .ico{width:30px;height:30px}
.staff{align-self:start}
.oh .btn{width:100%}
.doors{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.doors a{flex-direction:column;align-items:flex-start;justify-content:center;gap:0;border-radius:20px;min-height:64px;padding:8px 14px;font-size:14.5px;line-height:1.25;text-align:left}footer .sp{flex-basis:100%;height:0}}
@media(max-width:365px){.fams{column-gap:8px}
.fcol{overflow-wrap:anywhere}
.fcol b{font-size:15px}
.fams .ico{width:30px;height:30px}
.staff p{flex-direction:column}}
`;
