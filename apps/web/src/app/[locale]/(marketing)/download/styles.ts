import { DOWNLOAD_PLATFORMS } from '@/lib/download-platform';

// Latin signs and accents that this page uses and the tour's subset leaves out.
const extra = '/media/field-guide/nunitoextra.95707c8ff0d6.woff2';

const shown = DOWNLOAD_PLATFORMS.map(
  (platform) => `[data-primary=${platform}] .pick[data-platform=${platform}]`
).join(',');

/** What the download page adds to the flagship styles. */
export const downloadStyles = `
@font-face{font-family:Nunito;src:url("${extra}") format("woff2");font-weight:400 900;font-display:swap;unicode-range:U+0023,U+0026-0027,U+0040,U+005F,U+007B-007D,U+00C8,U+00E8,U+1EE8}
/* The page is short, so nothing is deferred and #lumen lands where it should. */
@media screen{main>.ch{content-visibility:visible}}
main{--pad:clamp(26px,10px + 2.5vw,46px)}
/* header */
.dl-more{display:flex;align-items:center;gap:4px;min-height:44px;padding:0 10px 0 14px;border:0;border-radius:99px;background:none;color:inherit;font:inherit;cursor:pointer}
.dl-more:hover,.dl-more:has(+:popover-open){background:var(--accent)}
.dl-more svg{width:18px;height:18px;transition:rotate .18s}
.dl-more:has(+:popover-open) svg{rotate:180deg}
.dl-menu{position:fixed;inset:86px auto auto calc(max(var(--gut) - 12px,(100vw - 1320px)/2) + 230px);width:460px;margin:0;padding:12px;border:0;border-radius:28px;background:var(--surface);color:inherit;box-shadow:var(--shadow-lg);grid-template-columns:1fr 1fr}
.dl-menu:popover-open{display:grid}
.dl-sub summary{display:flex;align-items:center;min-height:52px;padding:0 16px;border-radius:18px;font-size:21px;font-weight:800;letter-spacing:-.01em;cursor:pointer;list-style:none}
.dl-sub summary::-webkit-details-marker{display:none}
.dl-sub summary::after{content:"+";margin-left:auto;font-size:26px}
.dl-sub[open] summary::after{content:"−"}
.panel .dl-sub div{display:grid;grid-template-columns:1fr 1fr}
.panel .dl-sub a{min-height:46px;font-size:16px;font-weight:700}
/* this device */
.dl-top{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.1fr);gap:40px clamp(32px,5vw,80px);align-items:center}
.dl-top .lead{margin-top:20px;max-width:27em;text-wrap:balance}
.pick{display:none;margin-top:clamp(24px,2.6vw,36px)}
${shown}{display:block}
.pick p{margin-top:12px;font-size:16px;max-width:30em}
.dl-version time{white-space:nowrap}
.pick p.dl-version{font-weight:700}
.pick p.dl-version+p{margin-top:2px}
.pick h2.dl-limits{margin-top:18px;font-size:16px;font-weight:800;letter-spacing:0;line-height:1.4}
.pick h2.dl-limits+p{margin-top:4px}
.dl-details p.dl-limits{margin-bottom:0;font-weight:700}
.dl-details ul.dl-limits{margin:0 0 8px;padding-left:20px;list-style:disc}
.pick ul.dl-limits{display:grid;gap:4px;margin:4px 0 0;padding-left:20px;max-width:32em;font-size:16px;line-height:1.45;list-style:disc}
/* the picture */
.dl-art{--t:clamp(30px,3.7vw,52px);--h:clamp(400px,31vw,440px);--in:clamp(24px,2.5vw,36px);padding-top:clamp(26px,4vw,56px)}
.dl-art .in{overflow:visible}
.dl-art .u.a{display:none}
.dl-art .slot{bottom:var(--in);width:calc(100% - 2*var(--in));max-width:440px}
.dl-art .td-cal{--row:clamp(19px,1.7vw,24px);min-height:0;padding:16px 18px 18px 10px;border-radius:28px}
.dl-art .td-hm .d-scr{min-height:0;padding-bottom:18px}
.dl-art .d-res{display:none}
/* platforms */
.dl-all{margin-top:clamp(12px,1.4vw,20px);padding:clamp(40px,4.2vw,64px) 0 clamp(24px,2.4vw,36px);background:var(--blue)}
.dl-all h2{font-size:clamp(36px,4.6vw,66px)}
.dl-pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:clamp(14px,1.6vw,22px)}
.dl-all .dl-pair{margin:clamp(22px,2.4vw,34px) 0 14px}
.dl-card{display:flex;flex-direction:column;padding:var(--pad);border-radius:clamp(28px,3vw,42px);background:var(--surface)}
.dl-card h3{margin-bottom:10px;font-size:clamp(25px,2.2vw,31px);line-height:1.1;letter-spacing:-.03em}
.dl-card>ul{display:flex;flex:1;flex-direction:column}
.dl-row{display:flex;flex:1;justify-content:space-between;align-items:center;gap:8px 20px;min-height:100px;padding:14px 0;border-top:2px solid color-mix(in srgb,currentColor 11%,transparent)}
.dl-row:first-child{border-top:0}
.dl-card>ul{margin-bottom:-14px}
.dl-card h4{font-size:20px;font-weight:800;line-height:1.25;letter-spacing:-.015em}
.dl-row p{font-size:16px;line-height:1.4;color:var(--muted-foreground)}
.dl-row p.dl-version{color:inherit}
.dl-row>.btn{flex:none}
.dl-scan .qr{flex:none;width:88px;height:88px;padding:7px;border-radius:14px;background:#fff;color:var(--day-ink)}
[data-device=mobile] .dl-scan{display:none}
.dl-foot{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:4px 32px}
.dl-details[open]{flex-basis:100%}
.dl-details summary{display:inline-flex;align-items:center;gap:8px;min-height:44px;font-weight:700;cursor:pointer;list-style:none}
.dl-details summary::-webkit-details-marker{display:none}
.dl-details summary::before{content:"";width:8px;height:8px;margin:0 3px 3px 2px;border:solid currentColor;border-width:0 2.5px 2.5px 0;rotate:45deg;transition:rotate .18s}
.dl-details[open] summary::before{rotate:225deg;margin-bottom:-3px}
.dl-details .dl-card{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:32px clamp(28px,4vw,64px);margin:10px 0;font-size:16px;line-height:1.5}
.dl-details p{margin:2px 0 8px}
.dl-links{display:flex;flex-wrap:wrap;gap:0 24px}
.dl-sum{display:block;margin-bottom:10px;padding:12px 16px;border-radius:16px;background:var(--surface-sunken);font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;overflow-wrap:anywhere;user-select:all}
/* Lumen and the command line */
.dl-last{margin-block:clamp(12px,1.4vw,20px) clamp(20px,2.4vw,36px)}
.dl-last .dl-card{position:relative;align-items:flex-start}
.dl-last h2{font-size:clamp(32px,3.1vw,44px);line-height:1.1}
.dl-last h2+p{margin:10px 0 24px;max-width:27em}
.dl-lumen{background:var(--midnight);color:var(--paper)}
.dl-lumen :focus-visible{outline-color:var(--lemon)}
.dl-lumen .dl-mark{position:absolute;right:var(--pad);top:var(--pad);width:clamp(56px,6vw,84px)}
.dl-lumen h2,.dl-lumen h2+p{padding-right:clamp(64px,8vw,120px)}
.dl-tag{display:inline-block;padding:5px 11px;border-radius:99px;background:color-mix(in srgb,currentColor 16%,transparent);font-size:14px;font-weight:800;line-height:1.2;letter-spacing:0;vertical-align:.4em;white-space:nowrap}
.dl-do{display:flex;flex-wrap:wrap;align-items:center;gap:10px 20px;margin-top:auto}
.dl-do p{font-size:16px;opacity:.85}
.dl-lumen .dl-do+p{margin-top:16px;font-size:16px;max-width:30em}
/* Lumen, once the new app is the download for Macs */
.dl-lumen-link{display:flex;flex-wrap:wrap;align-items:center;gap:0 14px;margin-top:20px;font-size:16px}
.dl-last .dl-lumen-link h2{font-size:18px;letter-spacing:0}
.dl-lumen-link p{flex-basis:100%;color:var(--muted-foreground)}
.dl-cli{background:var(--surface-sunken)}
.dl-tools{display:flex;gap:4px;padding:4px;border:0;border-radius:99px;background:var(--surface)}
.dl-tools label{position:relative;display:grid;place-items:center;min-width:64px;min-height:40px;padding:0 16px;border-radius:99px;font-size:15px;font-weight:700;cursor:pointer}
.dl-tools input{position:absolute;inset:0;margin:0;opacity:0;cursor:pointer}
.dl-tools label:has(:checked){background:var(--primary);color:var(--primary-foreground)}
.dl-tools label:has(:focus-visible){outline:3px solid var(--ring);outline-offset:2px}
.dl-cli:has([value=bun]:checked) [data-tool=npm],.dl-cli:has([value=npm]:checked) [data-tool=bun]{display:none}
.dl-cmd{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:0 12px;width:100%;min-height:68px;margin:12px 0 8px;padding:8px 10px 8px 26px;border-radius:34px;background:var(--surface)}
.dl-cmd code{overflow-x:auto;white-space:nowrap;user-select:all;font:600 clamp(15px,1.3vw,18px)/1.5 ui-monospace,SFMono-Regular,Menlo,monospace}
.dl-cmd button{display:grid;place-items:center;width:48px;height:48px;border:0;border-radius:50%;background:var(--primary);color:var(--primary-foreground);cursor:pointer;transition:translate .18s cubic-bezier(.3,1.5,.5,1)}
.dl-cmd button:hover{translate:0 -2px}
.dl-cmd button:focus-visible{border-radius:50%}
.dl-cmd svg{width:22px;height:22px}
.dl-cmd .done,.dl-cmd[data-state=copied] .todo{display:none}
.dl-cmd[data-state=copied] .done{display:block}
.dl-cmd [role=status]{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.dl-cmd[data-state=failed] [role=status]{position:static;grid-column:1/-1;width:auto;height:auto;clip-path:none;font-size:15px;padding:4px 0}
@media(scripting:none){.dl-cmd button{display:none}}
@media(min-width:1101px) and (max-width:1240px){.links{margin-left:4px}.links a,.signin{padding-inline:9px}.dl-more{padding-inline:9px 5px}}
@media(max-width:820px){
  .dl-top,.dl-pair,.dl-details .dl-card{grid-template-columns:minmax(0,1fr)}
}
@media(max-width:600px){
  .dl-top{gap:44px}
  .dl-top .lead{margin-top:14px}
  .dl-art{--h:352px;--in:24px;padding-top:6px}
  .dl-art .u.a{display:block}
  .dl-art .u.b,.dl-scan{display:none}
  .dl-art .slot{max-width:208px}
  .dl-row{flex:1 0 auto;flex-wrap:wrap;align-content:center;min-height:88px}
  .dl-row>div{flex:1 1 140px}
  .dl-card h4{font-size:19px}
  .dl-row>.btn{padding:0 16px}
}
@media(forced-colors:active){.qr{forced-color-adjust:none}.dl-cmd button{border:2px solid}.dl-tools label:has(:checked){outline:2px solid}}
`;
