import { DOWNLOAD_PLATFORMS } from '@/lib/download-platform';

// Latin signs and accents that this page uses and the tour's subset leaves out.
const extra = '/media/field-guide/nunitoextra.95707c8ff0d6.woff2';

const own = (part: string) =>
  DOWNLOAD_PLATFORMS.map(
    (platform) =>
      `[data-primary=${platform}] ${part}[data-platform=${platform}]`
  ).join(',');

/** What the download page adds to the flagship styles. */
export const downloadStyles = `
@font-face{font-family:Nunito;src:url("${extra}") format("woff2");font-weight:400 900;font-display:swap;unicode-range:U+0023,U+0026-0027,U+0040,U+005F,U+007B-007D,U+00C8,U+00E8,U+1EE8}
/* The page is short, so nothing is deferred and links land where they should. */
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
/* Desktop release channel */
.dl-channel{display:inline-flex;flex-wrap:wrap;max-width:100%;padding:4px;margin-top:20px;background:var(--surface-sunken);border-radius:28px}
.dl-channel a{display:flex;align-items:center;justify-content:center;min-height:44px;padding:0 14px;border-radius:24px;color:inherit;text-decoration:none;font-weight:800;font-size:16px}
.dl-channel [aria-current]{background:var(--primary);color:var(--primary-foreground)}
.dl-channel a:focus-visible{outline:3px solid var(--ring);outline-offset:2px}
#nightly{margin-top:20px}
#nightly .lead+.lead{margin-top:8px}
#nightly .dl-hint{max-width:40em;margin-top:12px;font-size:16px;line-height:1.5;text-wrap:balance}
#nightly .dl-fold{max-width:34em;margin-top:10px}
#nightly .dl-fold summary{justify-content:flex-start;min-height:44px;font-size:16px}
#nightly .dl-fold summary::after{margin-left:0}
#nightly [hidden]{display:none}
/* this device */
.dl-top{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.1fr);gap:40px clamp(32px,5vw,80px);align-items:center}
.pick{display:none;margin-top:20px}
${own('.pick')}{display:block}
:is(.pick,#nightly) .lead{max-width:27em;font-size:clamp(18px,1.5vw,21px);line-height:1.4;text-wrap:balance}
:is(.pick,#nightly) .btn{margin-top:clamp(24px,2.6vw,36px)}
.dl-facts{margin-top:14px;font-size:16px;font-weight:600;text-wrap:balance}
.dl-ways{display:flex;flex-wrap:wrap;gap:0 28px;margin-top:10px;font-size:16px}
/* the picture */
.dl-art{--t:clamp(30px,3.7vw,52px);--h:clamp(400px,31vw,440px);--in:clamp(24px,2.5vw,36px);padding-top:clamp(26px,4vw,56px)}
.dl-art .in{overflow:visible}
.dl-art .u.a{display:none}
.dl-art .slot{bottom:var(--in);width:calc(100% - 2*var(--in));max-width:440px}
.dl-art .td-cal{--row:clamp(19px,1.7vw,24px);min-height:0;padding:16px 18px 18px 10px;border-radius:28px}
.dl-art .td-hm .d-scr{min-height:0;padding-bottom:18px}
.dl-art .d-res{display:none}
/* other devices */
.dl-all{margin-top:clamp(12px,1.4vw,20px);padding:clamp(40px,4.2vw,64px) 0 clamp(24px,2.4vw,36px);background:var(--blue)}
.dl-all h2{font-size:clamp(36px,4.6vw,66px)}
.dl-pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-items:start;gap:clamp(14px,1.6vw,22px)}
.dl-side{display:grid;gap:clamp(14px,1.6vw,22px)}
${own('.dl-row')},${own('.dl-web')}{display:none}
.dl-all .dl-pair{margin:clamp(22px,2.4vw,34px) 0 14px}
.dl-card{display:flex;flex-direction:column;padding:var(--pad);border-radius:clamp(28px,3vw,42px);background:var(--surface)}
.dl-card h3{margin-bottom:10px;font-size:clamp(25px,2.2vw,31px);line-height:1.1;letter-spacing:-.03em}
/* Cuts off the line above the first row, whichever row that is. */
.dl-card>ul{margin-bottom:-14px;clip-path:inset(3px -12px -12px)}
.dl-row{display:flex;justify-content:space-between;align-items:center;gap:8px 20px;min-height:88px;padding:14px 0;border-top:2px solid color-mix(in srgb,currentColor 11%,transparent)}
.dl-row>div{flex:1}
.dl-card h4{font-size:20px;font-weight:800;line-height:1.25;letter-spacing:-.015em}
.dl-row p,.dl-web p{font-size:16px;line-height:1.4;color:var(--muted-foreground);text-wrap:balance}
.dl-row .link{min-height:32px;font-size:16px}
.dl-card>.link{align-self:flex-start;margin-top:10px;font-size:16px}
.dl-web{flex-direction:row;align-items:center;justify-content:space-between;gap:20px;padding-block:24px}
.dl-web h3{margin:0}
.dl-row>.btn{flex:none}
.dl-scan .qr{flex:none;width:88px;height:88px;padding:7px;border-radius:14px;background:#fff;color:var(--day-ink)}
[data-device=mobile] .dl-scan{display:none}
/* before you install, good to know */
.dl-know{padding:clamp(40px,4.2vw,64px) 0 clamp(36px,4vw,60px)}
.dl-before{padding-bottom:0}
.dl-know>.wrap{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2fr);gap:20px clamp(32px,5vw,80px)}
.dl-know h2{font-size:clamp(32px,3.1vw,44px);line-height:1.1}
.dl-list>*{border-top:2px solid color-mix(in srgb,currentColor 11%,transparent)}
.dl-list>:first-child{border-top:0}
.dl-group{padding:22px 0;font-size:16px;line-height:1.5}
.dl-group:first-child{padding-top:6px}
.dl-group:focus,.dl-in h3:focus{outline:0}
.dl-group h3{font-size:20px;line-height:1.3;letter-spacing:-.015em}
.dl-points,.dl-steps{display:grid;gap:8px;max-width:44em;padding-left:1.3em}
.dl-points{list-style:disc}
.dl-steps{list-style:decimal}
:is(.dl-points,.dl-steps) li{padding-left:.25em}
.dl-steps .link{display:inline}
.dl-group>ul{margin-top:10px}
.dl-group>.dl-links{margin-top:8px}
.dl-folds{margin-top:10px}
.dl-group>ul+.dl-folds{margin-top:18px}
.dl-folds>*{border-top:2px solid color-mix(in srgb,currentColor 11%,transparent)}
.dl-folds summary{min-height:56px}
.dl-in :is(ul,ol)+*{margin-top:10px}
.dl-one,.dl-fold summary{display:flex;flex-wrap:wrap;align-items:center;gap:0 14px;min-height:64px;font-size:17px}
.dl-one{padding:10px 0}
.dl-one b,.dl-fold summary{font-weight:800}
.dl-fold summary{flex-wrap:nowrap;cursor:pointer;list-style:none}
.dl-fold summary::-webkit-details-marker{display:none}
.dl-fold summary::after{content:"";flex:none;width:9px;height:9px;margin:0 5px 4px auto;border:solid currentColor;border-width:0 2.5px 2.5px 0;rotate:45deg;transition:rotate .18s}
.dl-fold[open] summary::after{rotate:225deg;margin-bottom:-4px}
.dl-in{padding-bottom:22px;font-size:16px;line-height:1.5}
.dl-in h3{font-size:16px;line-height:1.5}
.dl-in p{max-width:44em}
.dl-in p+p,.dl-in *+h3{margin-top:12px}
.dl-in p .link{display:inline}
.dl-links{display:flex;flex-wrap:wrap;gap:0 24px}
.dl-sum{display:block;margin-top:4px;padding:12px 16px;border-radius:16px;background:var(--surface-sunken);font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;overflow-wrap:anywhere;user-select:all}
/* the command line */
.dl-tools{display:flex;gap:4px;padding:4px;border:0;width:fit-content;margin-top:12px;border-radius:99px;background:var(--surface-sunken)}
.dl-tools label{position:relative;display:grid;place-items:center;min-width:64px;min-height:40px;padding:0 16px;border-radius:99px;font-size:15px;font-weight:700;cursor:pointer}
.dl-tools input{position:absolute;inset:0;margin:0;opacity:0;cursor:pointer}
.dl-tools label:has(:checked){background:var(--primary);color:var(--primary-foreground)}
.dl-tools label:has(:focus-visible){outline:3px solid var(--ring);outline-offset:2px}
.dl-cli:has([value=bun]:checked) [data-tool=npm],.dl-cli:has([value=npm]:checked) [data-tool=bun]{display:none}
.dl-cmd{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:0 12px;width:100%;min-height:68px;margin:12px 0 8px;padding:8px 10px 8px 26px;border-radius:34px;background:var(--surface-sunken)}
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
  .dl-top,.dl-pair,.dl-know>.wrap{grid-template-columns:minmax(0,1fr)}
}
@media(max-width:600px){
  .dl-top{gap:44px}
  .pick{margin-top:14px}
  :is(.pick,#nightly) .btn{width:100%}
  .dl-ways{gap:0 22px}
  .dl-art{--h:352px;--in:24px;padding-top:6px}
  .dl-art .u.a{display:block}
  .dl-art .u.b,.dl-scan{display:none}
  .dl-art .slot{max-width:208px}
  .dl-card h4{font-size:19px}
  .dl-row{flex-wrap:wrap}.dl-row>div{flex-basis:150px}
  .dl-row>.btn{padding:0 16px}
  .dl-one{gap:0 10px;padding:12px 0}
  .dl-one b{flex-basis:100%}
}
@media(forced-colors:active){.qr{forced-color-adjust:none}.dl-cmd button{border:2px solid}.dl-tools label:has(:checked){outline:2px solid}}
`;
