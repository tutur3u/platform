export const shell = `
*{box-sizing:border-box;min-width:0;margin:0}
html{scroll-padding-top:104px;-webkit-text-size-adjust:100%}
body{background:var(--background);color:var(--foreground);font:400 17px/1.55 Nunito,ui-rounded,system-ui,sans-serif;overflow-x:clip;-webkit-font-smoothing:antialiased}
img,svg{display:block;max-width:100%}img{height:auto}ul,ol{list-style:none;padding:0}
a{color:inherit;text-decoration:none}:focus-visible{outline:3px solid var(--ring);outline-offset:3px;border-radius:12px}main:focus,section:focus,.sheet:focus{outline:0}
h1,h2,h3{font-weight:800;text-wrap:balance}p{text-wrap:pretty}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.wrap{width:min(1296px,100% - 2*var(--gut));margin-inline:auto}
.skip{position:fixed;left:16px;top:-90px;background:var(--primary);color:var(--primary-foreground);padding:12px 18px;border-radius:99px;z-index:90}
.skip:focus{top:16px}
.btn{position:relative;display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:0 24px;border-radius:99px;font-weight:800;font-size:16px;white-space:nowrap;background:var(--primary);color:var(--primary-foreground);transition:opacity .12s,translate .18s cubic-bezier(.3,1.5,.5,1)}
.btn:hover{translate:0 -2px}
.btn:active{translate:0 1px}
.btn:focus-visible{border-radius:99px}
.btn.big{min-height:60px;padding:0 34px;font-size:19px}
.btn.sm{min-height:44px;padding:0 20px;font-size:15px}
.btn.quiet{color:var(--foreground);background:var(--surface);box-shadow:inset 0 0 0 2px var(--border-strong)}
.btn.inv{background:var(--paper);color:var(--midnight)}
.link{display:inline-flex;align-items:center;min-height:44px;font-weight:700;text-decoration:underline;text-decoration-thickness:2px;text-underline-offset:5px;text-decoration-color:color-mix(in srgb,currentColor 40%,transparent)}
.link:hover{text-decoration-color:currentColor}
.top{position:fixed;inset:12px 0 auto;z-index:50;pointer-events:none}
.bar{pointer-events:auto;width:min(1296px,100% - 2*var(--gut) + 24px);margin-inline:auto;display:flex;align-items:center;gap:6px;height:64px;padding:0 10px 0 20px;border-radius:99px;background:var(--surface);box-shadow:var(--shadow-md);font-weight:700;font-size:15px}
.brand{display:flex;align-items:center;gap:9px;font-weight:800;font-size:20px;letter-spacing:-.02em;min-height:44px}
.brand img{width:30px;height:30px;flex:none}
.links{display:flex;margin-left:16px}
.links a,.signin{display:flex;align-items:center;min-height:44px;padding:0 14px;border-radius:99px;white-space:nowrap}
.links a:hover,.signin:hover,.lang a:hover{background:var(--accent)}
.sp{flex:1}
.lang{display:flex;padding:3px;border-radius:99px;background:var(--surface-sunken)}
.lang a{display:grid;place-items:center;min-width:44px;min-height:38px;padding:0 12px;border-radius:99px;font-size:14px}
.lang a[aria-current]{background:var(--primary);color:var(--primary-foreground);box-shadow:var(--shadow-sm)}
.burger,.x{display:none;place-items:center;width:44px;height:44px;border-radius:50%;background:var(--surface-sunken);flex:none}.burger svg,.x svg{width:24px;height:24px}
.sheet{display:none;position:fixed;inset:0;pointer-events:auto}.sheet:target{display:block}
.scrim{position:absolute;inset:0;background:var(--scrim)}
.panel{position:absolute;inset:12px 12px auto;max-width:460px;max-height:calc(100dvh - 24px);overflow:auto;margin-left:auto;padding:14px;border-radius:32px;background:var(--surface);box-shadow:var(--shadow-lg);display:grid;gap:12px}
.panel .x{display:grid;position:absolute;right:14px;top:14px;z-index:1}
.panel .jump a{display:flex;align-items:center;min-height:52px;padding:0 16px;border-radius:18px;font-size:21px;font-weight:800;letter-spacing:-.01em}.panel .jump a:hover{background:var(--accent)}
.panel .lang a{flex:1;min-height:46px;font-size:16px;font-weight:700}
#closed{position:fixed;top:0}
/* Defer layout past the task story. Remember measured heights on return visits. */
@media screen{
  main>:is(.ch,.line,.price,.open,.end){content-visibility:auto;contain-intrinsic-block-size:auto var(--estimate)}
  /* Resolve preceding sections before the browser scrolls to an anchor. */
  main>section:has(~ :target),main>section:target{content-visibility:visible}
  .you{--estimate:580px}.team{--estimate:2000px}.world{--estimate:900px}
  .line{--estimate:210px}.price{--estimate:980px}.open{--estimate:420px}.end{--estimate:560px}
  @media(max-width:1100px){
    .team{--estimate:2600px}.line{--estimate:210px}.price{--estimate:1480px}
  }
  @media(max-width:820px){
    .you{--estimate:730px}.team{--estimate:clamp(3100px, 5200px - 265vw, 4300px)}.world{--estimate:1700px}
    .line{--estimate:210px}.price{--estimate:clamp(1780px, 2780px - 130vw, 2390px)}.open{--estimate:680px}.end{--estimate:420px}
  }
}
.hero{background:var(--stage);overflow:clip;border-radius:0 0 var(--round) var(--round);padding:104px 0 clamp(34px,3.4vw,52px)}
h1{font-size:clamp(42px,6.55vw,92px);line-height:.96;letter-spacing:-.04em}
.words,.end h2,.end .btn{position:relative;z-index:9}
.words{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:20px 64px;align-items:end;margin-top:22px}
.words p{font-size:clamp(17px,1.45vw,20px);line-height:1.42;max-width:31em}
.words .note{max-width:40em;font-size:16px;margin-top:6px}
.acts{justify-content:start;display:grid;grid-template-columns:auto auto;gap:4px 24px;align-items:center}
.acts small{font-size:15px;grid-column:1/-1;padding-left:6px}
.us{display:grid;grid-template-columns:25fr 43fr 30fr;gap:clamp(12px,2vw,30px);margin-top:clamp(40px,4.4vw,64px);--t:clamp(34px,4vw,60px);--h:clamp(280px,27vw,390px)}
.u{position:relative;height:var(--h);color:var(--c);--r:clamp(44px,6vw,90px)}
.ring{position:absolute;inset:0;border:var(--t) solid;border-top:0;border-radius:0 0 calc(var(--r) + var(--t)) calc(var(--r) + var(--t));z-index:2;pointer-events:none}
.ring::before,.ring::after{content:"";position:absolute;width:var(--t);background:currentColor;border-radius:99px}
.ring::before{left:calc(var(--t)*-1);top:calc(var(--t)/-2);height:var(--t)}
.ring::after{right:calc(var(--t)*-1);top:calc(var(--t)/-2);bottom:calc(var(--t)*-1)}
.u>.in{position:absolute;inset:-42px calc(var(--t) - 1px) calc(var(--t) - 1px);overflow:hidden;border-radius:0 0 var(--r) var(--r);z-index:1;color:var(--foreground)}
.u .slot{position:absolute;left:50%;translate:-50% 0}
.u>b{position:absolute;background:var(--c);width:max-content;margin-inline:auto;border-radius:99px;line-height:1.1;inset:auto 0 calc(var(--t) / 2);translate:0 50%;display:grid;place-items:center;z-index:5;font-weight:800;font-size:clamp(16px,1.75vw,25px);letter-spacing:-.02em;color:var(--ct)}
.u.a{--c:var(--u1);--ct:var(--u1t)}
.u.b{--c:var(--u2);--ct:var(--u2t)}
.u.c{--c:var(--u3);--ct:var(--u3t)}

.u.c>.in{overflow:visible;z-index:4}
.u.c .slot{width:calc(100% + 2*var(--t) + 44px);bottom:3%}
.hall{width:100%;height:auto;overflow:visible}
@media(max-width:1100px){
  .links,.bar>.lang,.signin{display:none}
  .burger{display:grid}
}
@media(max-width:820px){.words{grid-template-columns:1fr}
.us{--h:clamp(250px,40vw,320px)}}
@media(max-width:600px){
.top{inset:8px 0 auto}
.bar{height:60px;width:calc(100% - 16px);padding:0 8px 0 14px}
.brand{font-size:18px;gap:7px}
.brand img{width:27px;height:27px}
.btn.sm{padding:0 17px}
.hero{padding-top:92px}h1 br{display:none}
.words{margin-top:16px}
.acts{column-gap:20px}
.acts .big{padding:0 30px}
.us{grid-template-columns:minmax(0,1fr) minmax(0,1fr);--t:clamp(24px,6.6vw,44px);--h:clamp(200px,54vw,330px);row-gap:clamp(38px,10vw,64px);margin-top:clamp(38px,10vw,60px)}
.u{--r:clamp(38px,11vw,80px)}
.u.a{grid-area:1/1}
.u.b{grid-area:1/2}
.u.c{grid-area:2/1/3/3;--h:clamp(190px,54vw,320px)}
.u.c .slot{width:calc(100% + 2*var(--t) - 24px);bottom:0}
}
@media(max-width:350px){.brand span{position:absolute;clip-path:inset(50%)}
.acts{grid-template-columns:1fr}}
:lang(vi):is(h1,h2,h3){line-height:1.12}
:lang(vi).acts{display:flex;flex-wrap:wrap;align-items:center}
:lang(vi).acts small{flex-basis:100%}
@media(max-width:500px){.acts:lang(vi){gap:4px 12px}
.acts:lang(vi) .big{font-size:1rem;padding:0 15px}}


.panel .jump>a:first-child{padding-right:48px}
@supports not (interactivity:inert){
  body:has(.sheet:target) :is(main,footer,.skip),.bar:has(.sheet:target)>:not(.sheet,#closed){visibility:hidden}
}
body:has(.sheet:target) :is(main,footer,.skip),.bar:has(.sheet:target)>:not(.sheet,#closed){interactivity:inert}
:lang(vi).acts{max-width:26rem}
@media(max-width:24rem){.bar .btn.sm:lang(vi){font-size:14px;padding:0 10px}.brand{flex-shrink:0}}
@media(max-width:22rem){.acts .btn.big{padding-inline:20px}}
`;
