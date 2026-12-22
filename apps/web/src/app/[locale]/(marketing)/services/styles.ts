/**
 * Styles for `/services` and `/outsourcing`: the approved artifact design (v6.2) on Sorbet tokens
 * (packages/ui/src/sorbet-tokens.json), in light and dark. Motion stops under
 * prefers-reduced-motion. Keep apps/marketing and apps/web copies identical.
 */

// Self-hosted Nunito, fingerprinted under /media (the gateway serves /media/
// from Web for every app), the same files the /home/new document uses.
export const NUNITO_LATIN = '/media/field-guide/nunitolatin.3bfcede0ac30.woff2';
export const NUNITO_VIETNAMESE =
  '/media/field-guide/nunitovi.992f55caad78.woff2';

const fonts = `
@font-face{font-family:Nunito;src:url("${NUNITO_LATIN}") format("woff2");font-weight:400 900;font-display:swap}
@font-face{font-family:Nunito;src:url("${NUNITO_VIETNAMESE}") format("woff2");font-weight:400 900;font-display:swap;unicode-range:U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+0300-0301,U+0303-0304,U+0308-0309,U+0323,U+0329,U+1EA0-1EF9,U+20AB}
`;

export const styles = `${fonts}
:root{color-scheme:light dark;
--bg:light-dark(#fffbfa,#18151c);--surface:light-dark(#fff,#211d26);--sunken:light-dark(#fff1ee,#2a2530);--accent:light-dark(#ffe9e4,#2f2935);
--border:light-dark(#f0e1dd,#3a3241);--border-strong:light-dark(#dcc8c3,#544a5c);--field:light-dark(#8f8491,#7d7183);
--ink:light-dark(#26212b,#f6eff4);--muted:light-dark(#6b6170,#b3a8b5);--primary:light-dark(#26212b,#f6eff4);--on-primary:light-dark(#fffbfa,#18151c);--ring:light-dark(#2a55a8,#b5cdff);
--blue:light-dark(#c6daff,#22396b);--blue-ink:light-dark(#2a55a8,#b5cdff);--green:light-dark(#c6f0bc,#1e4a24);--green-ink:light-dark(#2b6e22,#aee6a4);
--purple:light-dark(#ddcdff,#3a2861);--purple-ink:light-dark(#6236b0,#d3bcff);--yellow:light-dark(#ffe896,#4a3c10);--yellow-ink:light-dark(#7a5800,#f5d97a);
--yellow-calm:light-dark(#fff2c2,#3a3115);--orange:light-dark(#ffd6a8,#55321a);--orange-ink:light-dark(#94480a,#ffc996);--pink:light-dark(#ffc8e3,#592341);--pink-ink:light-dark(#a2286a,#ffb4d6);
--teal:light-dark(#b9ebe2,#13443c);--teal-ink:light-dark(#17675e,#93e0d5);--red:light-dark(#ffc9c4,#5c2525);--red-ink:light-dark(#a8302e,#ffb3ae);
--stage:light-dark(#ffe896,#3a2861);--bezel:light-dark(#26212b,#0d0b10);
--sh-sm:light-dark(0 1px 2px rgba(38,33,43,.06),0 1px 2px rgba(0,0,0,.4));
--sh-md:light-dark(0 10px 30px -18px rgba(38,33,43,.35),0 10px 30px -18px rgba(0,0,0,.7));
--sh-lg:light-dark(0 24px 48px -24px rgba(38,33,43,.35),0 24px 48px -24px rgba(0,0,0,.8));
--round:clamp(40px,7vw,110px);--gut:clamp(16px,5vw,72px);--ease:cubic-bezier(.3,0,0,1)}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0;margin:0}
html{scroll-padding-top:100px;overflow-x:clip}
body{background:var(--bg);color:var(--ink);font:400 17px/1.55 Nunito,"Noto Sans",ui-rounded,system-ui,sans-serif;overflow-x:clip;-webkit-font-smoothing:antialiased}
ul,ol{list-style:none;padding:0}a{color:inherit;text-decoration:none}
h1,h2,h3{font-weight:800;text-wrap:balance}p{text-wrap:pretty}
svg{display:block;max-width:100%}
:focus-visible{outline:3px solid var(--ring);outline-offset:3px;border-radius:12px}
.skip{position:absolute;left:-9999px;top:12px;z-index:100;display:inline-flex;align-items:center;min-height:44px;padding:0 18px;border-radius:99px;background:var(--primary);color:var(--on-primary);font-weight:800;font-size:15px}
.skip:focus-visible{left:16px}
.wrap{width:min(1296px,100% - 2*var(--gut));margin-inline:auto}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:52px;padding:0 26px;border-radius:99px;font:800 16px/1 Nunito,sans-serif;white-space:nowrap;background:var(--primary);color:var(--on-primary);border:0;cursor:pointer;transition:translate .18s cubic-bezier(.3,1.5,.5,1)}
.btn:hover{translate:0 -2px}.btn:active{translate:0 1px}
.btn.quiet{background:var(--surface);color:var(--ink);box-shadow:inset 0 0 0 2px var(--border-strong)}
.btn svg{width:18px;height:18px}
.link{display:inline-flex;align-items:center;gap:6px;min-height:44px;font-weight:800;text-decoration:underline 2px;text-underline-offset:5px;text-decoration-color:color-mix(in srgb,currentColor 40%,transparent)}
.link:hover{text-decoration-color:currentColor}
.link svg{width:18px;height:18px;flex:none}
/* bar */
.top{position:sticky;top:10px;z-index:50;height:0}
.bar{width:min(1296px,100% - 2*var(--gut) + 24px);margin:0 auto;display:flex;align-items:center;gap:8px;min-height:64px;padding:6px 10px 6px 16px;border-radius:99px;background:var(--surface);box-shadow:var(--sh-md);translate:0 10px}
.brand{display:flex;align-items:center;gap:9px;font-weight:800;font-size:20px;letter-spacing:-.02em;min-width:44px;min-height:44px}
.brand svg{width:30px;height:30px;border-radius:7px;flex:none}
.sp{flex:1}
.seg{display:flex;padding:3px;border-radius:99px;background:var(--sunken)}
.seg a{display:grid;place-items:center;min-width:44px;min-height:44px;border-radius:99px;font-weight:700;font-size:14px;padding:0 12px}
.seg a[aria-current=page]{background:var(--primary);color:var(--on-primary);box-shadow:var(--sh-sm)}
.bar .btn{min-height:44px;padding:0 20px;font-size:15px}
/* hero */
.hero{background:var(--stage);border-radius:0 0 var(--round) var(--round);padding:118px 0 clamp(36px,4vw,56px);overflow:clip}
.eyebrow{display:inline-flex;font-weight:800;font-size:15px;padding:7px 14px;border-radius:99px;background:var(--surface);box-shadow:var(--sh-sm)}
h1{margin-top:20px;font-size:clamp(42px,6.4vw,92px);line-height:.96;letter-spacing:-.04em;max-width:18ch}
.hero-hub h1{margin-top:0}
.words{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:20px 56px;align-items:end;margin-top:24px}
.words p{font-size:clamp(17px,1.45vw,20px);line-height:1.45;max-width:34em}
.act{display:flex;flex-wrap:wrap;gap:12px;align-items:center}
.trust{display:flex;flex-wrap:wrap;gap:8px;margin-top:22px}
.trust li{background:color-mix(in srgb,var(--surface) 70%,transparent);border-radius:99px;padding:7px 14px;font-weight:700;font-size:15px}
.stage{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:clamp(14px,1.6vw,24px);margin-top:clamp(28px,3.4vw,48px)}
.u{position:relative;padding:22px 22px 0;display:flex;flex-direction:column;align-items:center}
.u:before{content:"";position:absolute;inset:0 0 0;border:clamp(26px,3vw,44px) solid var(--c);border-top:0;border-radius:0 0 clamp(90px,10vw,150px) clamp(90px,10vw,150px)}
.u .scr{position:relative;width:100%;height:clamp(250px,22vw,300px);background:var(--surface);border-radius:26px;box-shadow:var(--sh-md);overflow:hidden;padding:16px}
.u b{position:relative;margin:14px 0 clamp(18px,2vw,26px);font-size:clamp(20px,1.9vw,26px);font-weight:800;color:var(--ci);letter-spacing:-.01em}
/* design canvas */
.cv{position:absolute;inset:16px;border-radius:16px;background:linear-gradient(var(--border) 1px,transparent 1px) 0 0/22px 22px,linear-gradient(90deg,var(--border) 1px,transparent 1px) 0 0/22px 22px;opacity:.7}
.blk{position:absolute;border-radius:12px;box-shadow:var(--sh-sm)}
.b1{left:12%;top:14%;width:76%;height:18%;background:var(--purple)}
.b2{left:12%;top:38%;width:36%;height:30%;background:var(--blue)}
.b3{left:52%;top:38%;width:36%;height:30%;background:var(--pink)}
.b4{left:12%;top:74%;width:46%;height:12%;background:var(--primary);border-radius:99px}
.cur{position:absolute;left:62%;top:78%;width:22px;height:22px;color:var(--pink-ink)}
/* code */
.code{display:grid;gap:9px;padding-top:30px}
.code:before{content:"";position:absolute;left:16px;top:16px;width:46px;height:10px;border-radius:99px;background:radial-gradient(circle 5px at 5px 5px,var(--red) 98%,transparent) 0 0/18px 10px repeat-x}
.ln{height:12px;border-radius:99px;background:var(--c,var(--sunken));transform-origin:0 50%}
.ln.i1{margin-left:22px}.ln.i2{margin-left:44px}
/* launch */
.ph-mock{position:absolute;right:14px;top:14px;bottom:-30px;width:46%;border-radius:26px;border:6px solid var(--bezel);background:var(--bg);padding:16px 10px;display:grid;align-content:start;gap:7px}
.ph-mock i{display:block;height:22px;border-radius:9px}
.chart{position:absolute;left:14px;bottom:14px;width:50%;height:58%}
.chart path{fill:none;stroke:var(--green-ink);stroke-width:4;stroke-linecap:round;stroke-linejoin:round}
.chart .area{fill:var(--green);stroke:none;opacity:.8}
.live{position:absolute;left:14px;top:16px;display:flex;align-items:center;gap:6px;font-weight:800;font-size:14px;background:var(--green);color:var(--green-ink);border-radius:99px;padding:5px 12px}
.live i{width:8px;height:8px;border-radius:50%;background:currentColor}
/* sections */
.sec{padding:clamp(64px,7.4vw,112px) 0}
.sec.work-sec{padding-top:0}
.band{border-radius:var(--round);padding:clamp(56px,6.4vw,100px) 0}
.band+.band,.sec+.band{margin-top:clamp(12px,1.4vw,20px)}
h2{font-size:clamp(36px,4.9vw,70px);line-height:1;letter-spacing:-.035em}
.head{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:14px 64px;align-items:end}
.head p{font-size:clamp(17px,1.45vw,20px);line-height:1.45;max-width:32em}
.suite-head h2{max-width:20ch}
.more{display:flex;flex-wrap:wrap;gap:12px 28px;align-items:center;margin-top:clamp(28px,3vw,44px)}
/* offers — static read-only cards, no hover lift */
.offers{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:clamp(14px,1.6vw,22px);margin-top:clamp(28px,3.4vw,52px)}
.of{border-radius:clamp(28px,3vw,42px);background:var(--c);color:var(--ink);display:flex;flex-direction:column;overflow:hidden}
.of .tx{padding:clamp(22px,2.2vw,32px) clamp(22px,2.4vw,32px) 0}
.of .tx:only-child{padding-bottom:clamp(22px,2.2vw,32px)}
.of h3{font-size:clamp(26px,2.4vw,34px);line-height:1.02;letter-spacing:-.03em}
.of p{margin-top:10px;line-height:1.45}
.of .pr{display:inline-flex;margin-top:16px;background:var(--surface);border-radius:99px;padding:8px 16px;font-weight:900;font-size:18px;letter-spacing:-.01em}
.of .art{margin-top:auto;padding:24px clamp(18px,2vw,28px) 0;height:230px;position:relative}
.mk{position:relative;height:100%;background:var(--surface);border-radius:24px 24px 0 0;box-shadow:var(--sh-md);padding:16px;overflow:hidden}
/* recent work 3-col cards (full-bleed cover, white rounded card, left-aligned client logo + bold headline, no arrow) */
.work-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:clamp(16px,1.8vw,24px);margin-top:clamp(28px,3.2vw,44px)}
.pcard{display:flex;flex-direction:column;background:var(--surface);border-radius:24px;overflow:hidden;box-shadow:var(--sh-md);border:1px solid color-mix(in srgb,var(--border) 85%,transparent);transition:translate .2s var(--ease),box-shadow .2s var(--ease)}
.pcard:hover{translate:0 -3px;box-shadow:var(--sh-lg)}
.pcard-media{position:relative;aspect-ratio:16/10;background:var(--sunken);overflow:hidden}
.pcard-media img{width:100%;height:100%;object-fit:cover;display:block}
.pcard-body{padding:20px 22px 24px;display:flex;flex-direction:column;gap:12px;flex:1}
.pcard-brand{display:flex;align-items:center;gap:10px;min-height:28px}
.pcard-logo{width:28px;height:28px;object-fit:contain;border-radius:6px;flex:none}
.pcard-logo.wide{width:auto;max-width:78px;height:24px;border-radius:0}
.pcard-name{font-size:14.5px;font-weight:800;color:var(--muted);letter-spacing:-.01em}
.pcard-title{font-size:18px;line-height:1.35;font-weight:800;color:var(--ink);letter-spacing:-.015em;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
/* official Tuturuuu One product chips (logo + official name, no arrow) */
.app-chips{display:flex;flex-wrap:wrap;gap:10px 12px;margin-top:clamp(28px,3vw,44px)}
.app-chip{display:inline-flex;align-items:center;gap:10px;min-height:48px;padding:6px 18px 6px 10px;border-radius:99px;background:var(--surface);color:var(--ink);font:800 15.5px/1 Nunito,sans-serif;box-shadow:inset 0 0 0 1.5px var(--border-strong),var(--sh-sm);transition:translate .16s var(--ease),box-shadow .16s var(--ease)}
.app-chip:hover{translate:0 -2px;box-shadow:inset 0 0 0 1.5px var(--primary),var(--sh-md)}
.app-ico{width:30px;height:30px;border-radius:50%;display:grid;place-items:center;background:var(--c);color:var(--ci);flex:none}
.app-ico svg{width:16px;height:16px}
/* mvp phone */
.phn{position:absolute;left:50%;top:18px;translate:-50% 0;width:150px;bottom:-40px;border:7px solid var(--bezel);border-radius:30px;background:var(--bg);padding:20px 10px 10px;display:grid;align-content:start;gap:8px}
.phn:before{content:"";position:absolute;left:50%;top:6px;translate:-50% 0;width:44px;height:7px;border-radius:99px;background:var(--bezel)}
.phn .hd{height:48px;border-radius:12px;background:var(--blue)}
.phn .row{display:grid;grid-template-columns:22px 1fr;gap:8px;align-items:center}
.phn .row i{width:22px;height:22px;border-radius:7px;background:var(--c)}
.phn .row s{display:block;height:9px;border-radius:99px;background:var(--sunken);text-decoration:none}
.phn .go{height:26px;border-radius:99px;background:var(--primary);margin-top:4px}
/* ai flow */
.flow{display:grid;grid-template-columns:auto 1fr auto 1fr;align-items:center;gap:6px;height:100%}
.doc{width:56px;height:72px;border-radius:10px;background:var(--sunken);padding:10px 8px;display:grid;align-content:start;gap:5px}
.doc s{display:block;height:5px;border-radius:99px;background:var(--border-strong)}
.wire{height:3px;border-radius:99px;background:repeating-linear-gradient(90deg,var(--purple-ink) 0 8px,transparent 8px 14px);background-size:28px 3px}
.spk{width:60px;height:60px;border-radius:50%;background:var(--purple);color:var(--purple-ink);display:grid;place-items:center}
.spk svg{width:30px;height:30px}
.outs{display:grid;gap:6px}
.outs span{font-size:12.5px;font-weight:800;border-radius:99px;padding:5px 10px;background:var(--c);color:var(--ci);white-space:normal;line-height:1.2}
/* why */
.why{background:var(--pink)}
.why .grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:clamp(20px,3vw,40px);margin-top:clamp(28px,3.4vw,48px);align-items:start}
.pts{display:grid;gap:12px}
.pt{background:var(--bg);border-radius:26px;padding:22px 24px;display:grid;grid-template-columns:44px minmax(0,1fr);gap:16px}
.pt .k{width:44px;height:44px;border-radius:50%;display:grid;place-items:center;background:var(--c);color:var(--ci)}
.pt .k svg{width:22px;height:22px}
.pt h3{font-size:19px;letter-spacing:-.01em}
.pt p{margin-top:4px;color:var(--muted);font-size:16px}
.viz{display:grid;gap:12px}
.card{background:var(--bg);border-radius:30px;padding:24px}
.card h4{font-size:15px;font-weight:800;color:var(--muted);margin-bottom:16px}
.tz{display:grid;gap:12px}
.tzr{display:grid;grid-template-columns:11em minmax(0,1fr);gap:12px;align-items:center;font-weight:800;font-size:15px}
.trk{position:relative;height:34px;border-radius:99px;background:var(--sunken)}
.trk i{position:absolute;top:0;bottom:0;border-radius:99px;background:var(--c)}
.ov{position:absolute;top:-8px;bottom:-8px;border-radius:14px;border:2.5px dashed var(--pink-ink)}
.tzn{margin-top:14px;font-size:14.5px;font-weight:700}
.cad{display:grid;grid-template-columns:repeat(10,minmax(0,1fr));gap:5px;align-items:end}
.cad i{height:44px;border-radius:9px;background:var(--sunken);display:block;position:relative}
.cad i.r{background:var(--blue)}
.cad i.d{background:var(--green);height:64px}
.cadl{display:grid;grid-template-columns:1fr 1fr;margin-top:8px;font-size:13.5px;font-weight:800;color:var(--muted)}
.cadl span:last-child{text-align:right}
.key{display:flex;flex-wrap:wrap;gap:8px 16px;margin-top:14px;font-size:14px;font-weight:700}
.key span{display:flex;align-items:center;gap:6px}.key i{width:14px;height:14px;border-radius:4px;background:var(--c)}
.ladder{background:var(--blue)}
.mods{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:clamp(14px,1.6vw,22px);margin-top:clamp(28px,3.4vw,48px)}
.md{background:var(--bg);border-radius:clamp(28px,3vw,40px);padding:clamp(22px,2.2vw,30px);display:flex;flex-direction:column}
.md h3{font-size:clamp(24px,2.2vw,30px);letter-spacing:-.03em;line-height:1.05}
.md .big{font-size:clamp(22px,2vw,28px);font-weight:900;letter-spacing:-.02em;line-height:1.15}
/* process */
.steps{position:relative;margin-top:clamp(28px,3.4vw,48px)}
.steps>ol{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:clamp(16px,2vw,28px)}
.track{position:absolute;left:0;right:0;top:20px;height:16px;border-radius:99px;background:var(--sunken)}
.track i{position:absolute;inset:0;border-radius:99px;background:var(--u,var(--green));transform-origin:0 50%}
.st{position:relative;display:flex;flex-direction:column}
.st .n{width:56px;height:56px;border-radius:50%;display:grid;place-items:center;background:var(--c);color:var(--ci);font-weight:900;font-size:26px;box-shadow:0 0 0 8px var(--bg)}
.st h3{font-size:clamp(20px,1.7vw,24px);line-height:1.15;letter-spacing:-.02em;margin-top:18px}
.st p{color:var(--muted);margin:6px 0 16px}
.sv{margin-top:auto;height:130px;border-radius:24px;background:var(--surface);box-shadow:var(--sh-md);padding:14px;position:relative;overflow:hidden}
.tag{position:absolute;right:12px;top:12px;font-weight:900;font-size:14px;border-radius:99px;padding:4px 11px;background:var(--c);color:var(--ci)}
.call{display:grid;grid-template-columns:1fr 1fr;gap:8px;height:100%;padding-top:26px}
.call div{border-radius:14px;background:var(--sunken);display:grid;place-items:center}
.call div i{width:30px;height:30px;border-radius:50%;background:var(--c)}
.pdoc{display:grid;gap:7px;padding-top:30px;width:70%}
.pdoc s{display:block;height:8px;border-radius:99px;background:var(--sunken)}
.pdoc s:nth-child(1){width:60%;background:var(--yellow)}
.spr{display:grid;gap:8px;padding-top:32px}
.spr div{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}
.spr i{height:20px;border-radius:7px;background:var(--purple);position:relative}
.spr i:after{content:"";position:absolute;right:-3px;top:50%;width:12px;height:12px;margin-top:-6px;border-radius:3px;background:var(--purple-ink);rotate:45deg}
.lch{display:flex;align-items:end;gap:8px;height:100%;padding-top:30px}
.lch .box{flex:1;height:70%;border-radius:12px;background:var(--sunken);display:grid;gap:5px;align-content:center;padding:8px}
.lch .box s{display:block;height:6px;border-radius:99px;background:var(--border-strong)}
.lch .rk{width:44px;height:44px;border-radius:50%;background:var(--yellow);color:var(--yellow-ink);display:grid;place-items:center;align-self:center}
.lch .rk svg{width:24px;height:24px}
/* faq */
.faq .grid{display:grid;grid-template-columns:minmax(0,.8fr) minmax(0,1.2fr);gap:clamp(24px,4vw,64px);align-items:start}
.qa{background:var(--surface);border-radius:32px;box-shadow:var(--sh-md);padding:8px 26px}
details{border-bottom:1px solid color-mix(in srgb,var(--border) 70%,transparent)}details:last-child{border:0}
summary{list-style:none;cursor:pointer;display:flex;justify-content:space-between;gap:16px;padding:20px 0;font-weight:800;font-size:18px;min-height:44px;letter-spacing:-.01em}
summary::-webkit-details-marker{display:none}
summary svg{flex:none;width:22px;height:22px;transition:rotate .18s}
details[open] summary svg{rotate:180deg}
details p{padding:0 0 20px;color:var(--muted);max-width:62ch}
/* end */
.end{background:var(--stage);border-radius:var(--round) var(--round) 0 0;padding:clamp(56px,6.4vw,100px) 0 clamp(40px,5vw,72px)}
.end .grid{display:grid;justify-items:center;text-align:center}
.end .act{justify-content:center}
.end h2{font-size:clamp(42px,6vw,88px);line-height:.96;letter-spacing:-.04em}
.end .lead{margin-top:18px;font-size:clamp(17px,1.45vw,20px);max-width:32em}
.end .act{margin-top:26px}
footer{background:var(--stage);padding:0 0 28px;font-weight:700;font-size:14.5px}
footer a{display:inline-flex;align-items:center;min-height:44px;padding:0 6px;text-decoration:underline 1px;text-underline-offset:4px}
footer .wrap{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;border-top:1px solid color-mix(in srgb,var(--ink) 12%,transparent);padding-top:14px}
.lad{gap:0}.lad .kick{font-size:14px;font-weight:800;color:var(--ci);background:var(--c);border-radius:99px;padding:4px 12px;align-self:flex-start}
.lad h3{margin-top:14px}.lsub{color:var(--muted);margin-top:4px}
.lad .big{margin-top:18px;font-size:clamp(30px,2.8vw,40px);font-weight:900;letter-spacing:-.03em;line-height:1.05}
.time{font-weight:700;color:var(--muted)}
.ticks{display:grid;gap:8px;margin-top:16px}.ticks li{display:grid;grid-template-columns:22px 1fr;gap:8px;font-weight:700}
.ticks svg{width:20px;height:20px;color:var(--green-ink);margin-top:2px}
.rows{display:grid;margin-top:16px}.rows li{display:flex;justify-content:space-between;gap:12px;padding:12px 0;border-top:1px solid var(--border);font-weight:700}.rows li:first-child{border-top:0}.rows b{font-weight:900;font-size:18px;white-space:nowrap}
.lfoot{margin-top:auto;padding-top:20px;font-size:14.5px;font-weight:700;color:var(--muted)}
.lad .btn{margin-top:12px;width:100%}
.lad.hi{box-shadow:inset 0 0 0 3px var(--primary)}
.ltrust{display:flex;flex-wrap:wrap;gap:10px 22px;margin-top:24px;font-weight:800}
.ltrust li{display:flex;align-items:center;gap:8px}.ltrust svg{width:20px;height:20px}
.pname{display:inline-flex;margin-top:28px;padding:10px 20px;border-radius:99px;background:var(--surface);box-shadow:var(--sh-sm);font-weight:800}
.pdesc{margin-top:18px;font-size:18px;font-weight:700}
.tiers{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:clamp(14px,1.6vw,22px);margin-top:20px}
.tier{position:relative;background:var(--surface);border-radius:24px;box-shadow:var(--sh-md);padding:24px;display:flex;flex-direction:column}
.tier.hi{box-shadow:inset 0 0 0 3px var(--blue-ink),var(--sh-lg)}
.badge{position:absolute;top:22px;right:22px;font-size:13.5px;font-weight:800;background:var(--blue);color:var(--blue-ink);border-radius:99px;padding:4px 12px}
.tier h3{font-size:22px;letter-spacing:-.02em}.tier .big{font-size:36px;font-weight:900;letter-spacing:-.03em;line-height:1.1;margin-top:4px}
.tdesc{margin-top:10px;font-weight:600}
.tier dl{display:grid;margin:auto 0 0;padding-top:18px}.tier dl div{display:flex;justify-content:space-between;gap:12px;padding:10px 0;border-top:1px solid var(--border)}
.tier dt{color:var(--muted);font-weight:700}.tier dd{margin:0;font-weight:800;text-align:right}
.tier .btn{margin-top:14px;width:100%}
.pfoot{margin-top:18px;text-align:center;font-weight:700;color:var(--muted)}
@media(max-width:1020px){.work-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:820px){.tiers{grid-template-columns:minmax(0,1fr)}}
@media(max-width:680px){.work-grid{grid-template-columns:minmax(0,1fr)}}
/* motion */
@media(prefers-reduced-motion:no-preference){
 .b1{animation:pop 6s var(--ease) infinite}.b2{animation:pop 6s var(--ease) .4s infinite}.b3{animation:pop 6s var(--ease) .8s infinite}.b4{animation:pop 6s var(--ease) 1.2s infinite}
 @keyframes pop{0%,8%{opacity:0;translate:0 10px;scale:.92}18%,88%{opacity:1;translate:0 0;scale:1}100%{opacity:0}}
 .cur{animation:cur 6s var(--ease) infinite}@keyframes cur{0%{translate:-60px -120px}30%{translate:0 0}60%{translate:-90px -60px}100%{translate:-60px -120px}}
 .ln{animation:type 6s steps(14,end) infinite;animation-delay:calc(var(--i)*.35s)}
 @keyframes type{0%,5%{scale:0 1}40%,92%{scale:1 1}100%{scale:0 1}}
 .chart path:not(.area){stroke-dasharray:400;animation:draw 6s var(--ease) infinite}@keyframes draw{0%,10%{stroke-dashoffset:400}55%,92%{stroke-dashoffset:0}100%{stroke-dashoffset:400}}
 .chart .area{animation:fade 6s var(--ease) infinite}@keyframes fade{0%,30%{opacity:0}60%,92%{opacity:.8}100%{opacity:0}}
 .ph-mock i{animation:pop 6s var(--ease) infinite;animation-delay:calc(var(--i)*.25s + 1s)}
 .live i{animation:blink 1.2s ease-in-out infinite}@keyframes blink{50%{opacity:.25}}
 .wire{animation:flow 1.2s linear infinite}@keyframes flow{to{background-position:28px 0}}
 .spk{animation:pulse 2.4s ease-in-out infinite}@keyframes pulse{50%{box-shadow:0 0 0 10px color-mix(in srgb,var(--purple) 50%,transparent)}}
 @keyframes spin{to{rotate:360deg}}
 @supports(animation-timeline:view()){
  .track i{animation:fill linear both;animation-timeline:view();animation-range:entry 30% cover 55%}@keyframes fill{from{scale:.02 1}}
 }
}
/* responsive */
@media(max-width:1100px){.offers,.mods{grid-template-columns:minmax(0,1fr)}.of .art{max-width:520px}}
@media(max-width:820px){
 .words,.head,.why .grid,.faq .grid{grid-template-columns:minmax(0,1fr)}
 .stage{grid-template-columns:minmax(0,1fr)}.u{max-width:440px;width:100%;margin-inline:auto}
 .track{display:none}.steps>ol{grid-template-columns:minmax(0,1fr);gap:28px}.st .n{box-shadow:none}
 .bar{width:min(1296px,100% - 16px);gap:6px;padding:6px 8px 6px 10px}
 .brand{font-size:17px;gap:7px}
 .brand svg{width:28px;height:28px}
 .bar .btn{padding:0 14px;font-size:13.5px}
 .seg a{padding:0 10px;font-size:13px}
}
@media(max-width:520px){
 .tzr{grid-template-columns:minmax(0,1fr);gap:6px}
 .brand span{display:none}
 .bar .btn{padding:0 12px;font-size:13px}
}
@media(prefers-reduced-motion:reduce){*,*:before,*:after{animation:none!important;transition:none!important}}
`;
