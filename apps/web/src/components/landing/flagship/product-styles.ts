export const productStyles = `
/* Tasks */
.td-board .d-cols{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
.td-board section{position:relative;background:light-dark(color-mix(in srgb,var(--surface) 50%,transparent),color-mix(in srgb,var(--background) 40%,transparent));border-radius:28px;padding:18px 12px 12px;min-height:304px;display:flex;flex-direction:column;gap:10px}
.td-board .d-h4{font-size:19px;padding:0 8px 4px}
.td .d-tc{background:var(--surface);border-radius:20px;padding:14px 14px 0 16px;display:block;font-size:16px;line-height:1.2;box-shadow:var(--shadow-md)}
.td .d-tc b{font-weight:800;display:block}
.td .d-tc small{white-space:nowrap}
.td .d-tc>span{display:flex;justify-content:space-between;align-items:center;min-height:48px}
.td .d-tc .d-bean{height:46px;align-self:flex-end;margin-right:-4px}
.td .d-tc.d-dn{background:light-dark(color-mix(in srgb,var(--surface) 55%,transparent),color-mix(in srgb,var(--background) 40%,transparent));box-shadow:none}
.td .d-tc.d-dn{display:flex;align-items:center;justify-content:space-between;gap:8px;padding-top:0;min-height:50px}
.td .d-tc.d-dn>span{gap:4px;flex:none}
.td .d-tc.d-dn .d-bean{height:42px}
.td .d-dn small{color:var(--green-ink)}
.td .d-tc.d-star{background:var(--pop-p);color:var(--pop-ink);display:none}
.td .d-tc.d-star small{color:inherit;font-weight:800}
.td .d-tc.d-star .d-bean{height:72px}
.td-board:has(#td-t1:checked) .d-s1,.td-board:has(#td-t2:checked) .d-s2,.td-board:has(#td-t3:checked) .d-s3{display:block}
.td-board .d-ft{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:14px;margin-top:16px}
.td-seg{display:flex;border-radius:99px;background:light-dark(color-mix(in srgb,var(--surface) 50%,transparent),color-mix(in srgb,var(--background) 40%,transparent));padding:4px}
.td-seg label{border-radius:99px}
.td-seg span{display:flex;align-items:center;min-height:44px;padding:0 18px;border-radius:99px;font-weight:700}
.td-seg :checked+span{background:var(--primary);color:var(--primary-foreground)}
.td-board .d-beads{display:flex;align-items:center;gap:12px;font-weight:800}
.td-board .d-beads span{display:flex;gap:5px}
.td-board .d-beads i{width:20px;height:20px;border-radius:99px;border:3px solid var(--green-ink)}
.td-board .d-beads i:nth-child(-n+2),.td-board:has(#td-t3:checked) .d-beads i:nth-child(3){background:var(--green-ink)}
.td-board .d-n3,.td-board:has(#td-t3:checked) .d-n2{display:none}
.td-board:has(#td-t3:checked) .d-n3{display:inline}
.td-board:has(#td-t3:checked) .d-cf{display:block;top:120px}
@container (max-width:560px){.td-board .d-cols{grid-template-columns:minmax(0,1fr);gap:8px}
.td-board section{min-height:0;border-radius:22px;padding:14px 10px 10px}
.td-board .d-tc:not(.d-star){display:flex;align-items:center;justify-content:space-between;gap:10px;padding-top:0;box-shadow:none}
.td-board .d-tc>span{gap:10px}
.td-board .d-ft,.td-seg{justify-content:center}
.td-seg span{padding:0 13px}}

/* Mira */
.td-mira{padding:clamp(18px,4cqi,32px)}
.td-mira .d-out{min-height:286px;display:grid}
.td-mira section{display:none;grid-area:1/1;align-content:space-between;gap:20px}
.td-mira:has(.d-q1:checked) .d-a1,.td-mira:has(.d-q2:checked) .d-a2,.td-mira:has(.d-q3:checked) .d-a3{display:grid}
.td-mira .d-urg{display:grid;gap:8px}
.td-mira .d-urg li{display:flex;justify-content:space-between;align-items:center;gap:12px;min-height:88px;padding:8px 24px;border-radius:28px;background:var(--k);font-size:clamp(19px,3.6cqi,28px);line-height:1.1;letter-spacing:-.02em}
.td-mira .d-urg li+li{width:88%;min-height:62px;border-radius:22px;font-size:clamp(16px,2.6cqi,20px);letter-spacing:-.01em}
.td-mira .d-urg li+li+li{width:76%;min-height:48px;border-radius:18px;font-size:16px;letter-spacing:0}
.td-mira .d-urg b{font-weight:800}
.td-mira .d-urg span{font-weight:700;white-space:nowrap;font-size:16px;letter-spacing:0}
.td-mira .d-a2{align-content:start;gap:34px}
.td-mira .d-a3{align-content:start;gap:26px}
.td-mira .d-src{font-size:14px;font-weight:600;color:var(--muted-foreground);display:flex;flex-wrap:wrap;align-items:center;gap:4px 7px}
.td-mira .d-src svg:nth-of-type(2){margin-left:12px}
.td-mira .d-dr{display:grid;gap:18px;justify-items:end}
.td-mira .d-dr p{display:flex;align-items:flex-end;gap:14px;font-size:18px;line-height:1.4;width:100%}
.td-mira .d-dr p .d-bean{height:96px}
.td-mira .d-dr p span{background:var(--purple);border-radius:26px 26px 26px 6px;padding:20px 24px;margin-bottom:14px;flex:1}
.td .d-bars{display:grid;gap:14px}
.td .d-bars div{display:grid;grid-template-columns:1fr auto;gap:5px 12px;font-size:16px;font-weight:700}
.td .d-bars dd{font-variant-numeric:tabular-nums;font-weight:800}
.td .d-bars div::after{content:"";grid-column:1/-1;height:22px;border-radius:4px 11px 11px 4px;width:calc(var(--v)*100%);background:var(--purple-ink);transform-origin:0}
.td-mira .d-asks{display:flex;flex-wrap:wrap;gap:8px;margin-top:22px;padding-top:18px;border-top:2px solid var(--border)}
.td-mira .d-asks label{border-radius:99px}
.td-mira .d-asks label:has(>input:focus-visible){outline-offset:-4px;outline-color:currentColor}
.td-mira .d-asks label:has(>input:focus-visible:checked){outline-color:var(--primary-foreground)}
.td-mira .d-asks span{display:flex;align-items:center;min-height:46px;padding:0 18px;border-radius:99px;background:var(--surface-sunken);font-weight:700}
.td-mira .d-asks :checked+span{background:var(--primary);color:var(--primary-foreground)}
@container (max-width:460px){.td-mira .d-dr p .d-bean{height:64px}
.td-mira .d-dr p{font-size:16px;gap:8px}
.td-mira .d-dr p span{padding:16px}
.td-mira .d-out{min-height:262px}
.td-mira section{gap:14px!important}
.td-mira .d-asks{margin-top:14px;padding-top:12px;gap:6px}
.td-mira .d-asks span{padding:0 12px;font-size:14px}
.td-mira .d-say{font-size:16px}
.td-mira .d-urg li+li,.td-mira .d-urg li+li+li{width:100%}
.td-mira .d-urg li{padding:8px 18px;min-height:72px}}

/* Finance */
.td-fin{display:grid;grid-template-columns:minmax(0,11fr) minmax(0,10fr);gap:clamp(16px,4cqi,36px);align-items:center}
.td-fin{--wy:var(--pop-y);--wp:var(--pop-p);--wb:var(--pop-b)}
.td-fin .d-w-l{--c:var(--wy);--ci:var(--yellow-ink)}
.td-fin .d-w-c{--c:var(--wp);--ci:var(--pink-ink)}
.td-fin .d-w-p{--c:var(--wb);--ci:var(--blue-ink)}
.td-fin .d-jar{width:100%;height:auto;overflow:visible;display:block}
.td-fin .d-glass{fill:light-dark(color-mix(in srgb,var(--surface) 45%,transparent),color-mix(in srgb,var(--background) 35%,transparent));stroke:light-dark(var(--surface),var(--teal-ink));stroke-width:34;stroke-linecap:round}
.td-fin circle{fill:var(--c);stroke:var(--ci);stroke-width:0}
.td-fin text{text-anchor:middle;font-weight:800;font-size:14px;fill:var(--pop-ink)}
.td-fin .d-big{font-size:36px;letter-spacing:-.03em}
.td-fin .d-mid{font-size:17px}
.td-fin g{transition:opacity .28s}
.td-fin:has(.d-f1:checked) .d-jar g:not(.d-w-l),.td-fin:has(.d-f2:checked) .d-jar g:not(.d-w-c),.td-fin:has(.d-f3:checked) .d-jar g:not(.d-w-p){opacity:.16}
.td-fin .d-sum span{font-weight:700;display:block}
.td-fin .d-sum strong{font-size:clamp(38px,8.4cqi,58px);line-height:1;letter-spacing:-.045em;font-weight:800;display:none}
.td-fin:has(.d-f0:checked) .d-s0,.td-fin:has(.d-f1:checked) .d-s1,.td-fin:has(.d-f2:checked) .d-s2,.td-fin:has(.d-f3:checked) .d-s3{display:block}
.td-fin fieldset{display:flex;flex-wrap:wrap;gap:8px;margin:14px 0}
.td-fin label{border-radius:99px}
.td-fin label span{display:flex;align-items:center;gap:8px;min-height:44px;padding:0 16px 0 12px;border-radius:99px;background:light-dark(color-mix(in srgb,var(--surface) 60%,transparent),color-mix(in srgb,var(--background) 45%,transparent));font-weight:700}
.td-fin i{width:16px;height:16px;border-radius:99px;background:var(--c,conic-gradient(var(--wy) 33%,var(--wp) 0 66%,var(--wb) 0));box-shadow:0 0 0 2px var(--ci,var(--foreground));flex:none}
.td-fin :checked+span{background:var(--primary);color:var(--primary-foreground)}
.td-fin .d-tx li{display:flex;align-items:center;gap:11px;min-height:31px;font-weight:600;font-size:16px}
.td-fin .d-tx i{width:12px;height:12px}
.td-fin .d-tx b{margin-left:auto;font-weight:800;font-variant-numeric:tabular-nums}
.td-fin:has(.d-f1:checked) .d-tx li:not(.d-w-l),.td-fin:has(.d-f2:checked) .d-tx li:not(.d-w-c),.td-fin:has(.d-f3:checked) .d-tx li:not(.d-w-p){display:none}
.td-fin .d-tx{min-height:155px}
@container (max-width:560px){.td-fin .d-jar{max-width:300px;margin:auto}
.td-fin figure,.td-fin .d-sd{grid-column:1/-1}}

/* Meet */
.td-meet .d-wrapm{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,7fr);gap:20px;align-items:stretch}
.td-meet .d-poll{background:var(--surface);border-radius:28px;padding:24px 20px 20px;display:flex;flex-direction:column;justify-content:space-between;box-shadow:var(--shadow-lg)}
.td-meet .d-poll legend{float:left;font-weight:800;font-size:22px;line-height:1.15;letter-spacing:-.02em;margin-bottom:16px}
.td-meet .d-sl{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;clear:both;flex:1}
.td-meet .d-sl label{border-radius:24px;background:var(--surface-sunken);display:flex;flex-direction:column;align-items:center;justify-content:flex-end;min-height:270px;padding:12px 4px 0;transition:background-color .18s}
.td-meet .d-st{display:flex;flex-direction:column;align-items:center;justify-content:flex-end}
.td-meet .d-st .d-bean{height:60px;margin-bottom:-7px}
.td-meet .d-st em{order:-1;opacity:.28;filter:grayscale(1)}
.td-meet .d-sl label:has(:checked) em{opacity:1;filter:none}
.td-meet .d-sl b{position:relative;z-index:1;width:100%;text-align:center;padding:9px 0 11px;background:var(--surface-sunken);border-radius:0 0 24px 24px;font-weight:800;font-size:16px}
.td-meet .d-sl label:has(:checked),.td-meet .d-sl label:has(:checked) b{background:var(--pop-y);color:var(--pop-ink)}
.td-meet .d-sl .d-best:has(:checked),.td-meet .d-sl .d-best:has(:checked) b{background:var(--pop-g);color:var(--pop-ink)}
.td-meet .d-best:has(:checked) .d-st .d-bean{filter:drop-shadow(0 1px 1px var(--green-ink))}
.td-meet .d-poll p{margin-top:14px;font-weight:700;font-size:15px;min-height:42px}
.td-meet .d-yes .d-tick{margin-right:6px}
.td-meet .d-yes,.td-meet:has(.d-best :checked) .d-no{display:none}
.td-meet:has(.d-best :checked) .d-yes{display:inline;color:var(--green-ink)}
.td-meet .d-call{display:flex;flex-direction:column;gap:10px;background:var(--surface);border-radius:28px;padding:12px;box-shadow:var(--shadow-lg)}
.td-meet .d-tiles{display:grid;grid-template-columns:1fr 1fr;gap:8px;flex:1}
.td-meet .d-tiles>div{position:relative;border-radius:20px;background:var(--k);min-height:138px;overflow:hidden}
.td-meet .d-tiles .d-bean{position:absolute;left:50%;bottom:-18px;height:126px;margin-left:-47px}
.td-meet .d-tiles span{position:absolute;left:8px;bottom:8px;background:light-dark(color-mix(in srgb,var(--surface) 86%,transparent),color-mix(in srgb,var(--background) 78%,transparent));border-radius:99px;padding:3px 11px;font-size:14px;font-weight:700;display:flex;gap:6px;align-items:center}
.td-meet .d-talk{box-shadow:inset 0 0 0 4px var(--blue-ink)}
.td-meet .d-talk span i{width:14px;height:12px;background:linear-gradient(90deg,var(--blue-ink) 3px,transparent 0 5px,var(--blue-ink) 0 8px,transparent 0 10px,var(--blue-ink) 0 13px,transparent 0)}
.td-meet .d-mut{display:none;width:15px;height:15px;fill:none;stroke:var(--red-ink);stroke-width:2.4;stroke-linecap:round}
.td-meet:has(.d-k-mic:not(:checked)) .d-mut{display:block}
.td-meet .d-me strong{display:none;position:absolute;inset:0;place-items:center;font-size:44px;font-weight:800;color:var(--pink-ink)}
.td-meet:has(.d-k-cam:not(:checked)) .d-me{& .d-bean,& .d-arm{display:none}
& strong{display:grid}}
.td-meet .d-arm{position:absolute;left:calc(50% + 34px);bottom:-100px;width:17px;height:84px;border-radius:99px;background:color-mix(in oklab,var(--pink-pastel),var(--pink-deep) 42%);rotate:16deg;transition:bottom .28s var(--ease,ease)}
.td-meet:has(.d-k-hand:checked) .d-arm{bottom:4px}



.td-meet .d-ctl{display:flex;flex-wrap:wrap;justify-content:center;gap:8px}
.td-meet .d-ctl label{border-radius:99px}
.td-meet .d-ctl span{display:flex;align-items:center;min-height:44px;padding:0 18px;border-radius:99px;font-weight:700;background:var(--surface-sunken);text-decoration:line-through;text-decoration-thickness:2px}
.td-meet .d-ctl label:last-child span{text-decoration:none}
.td-meet .d-ctl :checked+span{box-shadow:inset 0 0 0 2px var(--foreground);background:var(--blue);text-decoration:none}
.td-meet .d-ctl .d-k-hand:checked+span{background:var(--yellow)}
@container (max-width:640px){.td-meet .d-wrapm{gap:12px;grid-template-columns:minmax(0,9fr) minmax(0,11fr)}
.td-meet .d-poll{padding:18px 12px 12px;border-radius:24px}
.td-meet .d-poll legend{font-size:19px;margin-bottom:10px}
.td-meet .d-sl{gap:5px}
.td-meet .d-sl label{min-height:212px;border-radius:18px}
.td-meet .d-sl b{font-size:14px;border-radius:0 0 18px 18px}
.td-meet .d-st .d-bean{height:50px}
.td-meet .d-poll p{font-size:14px;line-height:1.25;margin-top:10px;min-height:36px}
.td-meet .d-call{padding:8px;gap:8px;border-radius:24px}
.td-meet .d-tiles>div{min-height:92px;border-radius:17px}
.td-meet .d-tiles .d-bean{height:92px;margin-left:-18px;bottom:-14px}
.td-meet .d-tiles span{left:5px;bottom:5px;font-size:13px;padding:2px 9px}

.td-meet .d-ctl{gap:5px}
.td-meet .d-ctl span{padding:0 12px;font-size:14px}}
@container (max-width:430px){.td-meet .d-wrapm{grid-template-columns:minmax(0,1fr)}
.td-meet .d-tiles>div{min-height:112px}
.td-meet .d-tiles .d-bean{height:106px;margin-left:-40px}
.td-meet .d-ctl span{padding:0 16px}}

/* Docs, Sheets, Slides, Drive */
.td-docs,.td-sheets,.td-slides{overflow:hidden}
.td :is(.td-docs,.td-sheets,.td-slides)>header,.td-docs>header,.td-sheets>header,.td-slides>header{display:flex;align-items:center;gap:9px;min-height:62px;padding:8px 12px 8px 20px;font-weight:800;font-size:17px}
.td header .d-ic{width:24px;height:24px}
.td header fieldset{display:flex;gap:4px;margin-left:auto}
.td-docs header label{border-radius:14px}
.td-docs header label>span{display:grid;place-items:center;width:44px;height:44px;border-radius:14px;font-size:18px}
.td-docs header :checked+span{background:var(--primary);color:var(--primary-foreground)}
.td-docs mark{background:var(--pop-y);color:var(--pop-ink);border-radius:6px;padding:0 6px}
.td-docs .d-pg{padding:8px 26px 32px;font-size:16px;line-height:1.5}
.td-docs textarea{display:block;width:calc(100% + 16px);margin:0 -8px;padding:4px 8px;border:0;border-radius:12px;resize:none;background:none;color:inherit;font:800 clamp(28px,9cqi,36px)/1.05 Nunito,ui-rounded,sans-serif;letter-spacing:-.03em;field-sizing:content}
.td-docs textarea:hover{background:var(--surface-sunken)}
.td-docs .d-h5{font-size:18px;margin:20px 0 6px}
.td-docs .d-sel{border-radius:6px;-webkit-box-decoration-break:clone;box-decoration-break:clone;padding:2px 0}
.td-docs:has(.d-k-h:checked) .d-sel{background:var(--pop-y);color:var(--pop-ink)}
.td-docs:has(.d-k-b:checked) .d-sel{font-weight:800}
.td-docs:has(.d-k-i:checked) .d-sel{font-style:italic}
.td-docs .d-cur{position:relative;margin-left:3px;border-left:3px solid var(--blue-ink);background:var(--blue);color:var(--blue-ink);font-size:13px;font-weight:800;padding:2px 9px 2px 7px;border-radius:0 9px 9px 0}
.td-sheets code{margin-left:auto;font:700 15px Nunito,sans-serif;background:var(--green);color:var(--green-ink);border-radius:99px;padding:6px 14px}
.td-sheets table{width:100%;border-collapse:collapse;font-size:16px;font-variant-numeric:tabular-nums}
.td-sheets :is(th,td){padding:0 14px 0 20px;height:54px;border-top:2px solid var(--border);font-weight:600;text-align:left;position:relative}
.td-sheets thead th{height:36px;background:var(--surface-sunken);color:var(--muted-foreground);font-size:14px}
.td-sheets :is(td,thead th+th){text-align:right;width:42%;border-left:2px solid var(--border)}
.td-sheets tbody th::after{content:"";position:absolute;left:20px;bottom:7px;height:8px;border-radius:2px 8px 8px 2px;width:calc((100% - 34px)*var(--v)/var(--m));background:var(--green-ink);transition:width .28s}
.td-sheets tbody th{padding-bottom:12px;line-height:1.1}
.td-sheets tfoot :is(th,td){font-weight:800;font-size:22px;height:66px;letter-spacing:-.02em}
.td-sheets tfoot td{background:var(--green);box-shadow:inset 0 0 0 3px var(--green-ink);padding-right:20px;border-radius:0 0 28px}
.td-sheets{--m:600}
.td-sheets:has(.d-z2:checked){--m:1200}
.td-sheets:has(.d-z3:checked){--m:1800}
.td-sheets .d-ads{--v:var(--m)}
.td-sheets .d-prf{--v:186.5}
.td-sheets .d-pho{--v:79}
.td-sheets td b{display:none;font-weight:inherit}
.td-sheets td b:only-child,.td-sheets:has(.d-z1:checked) .d-v1,.td-sheets:has(.d-z2:checked) .d-v2,.td-sheets:has(.d-z3:checked) .d-v3{display:inline}
.td-sheets td{font-weight:700;padding-right:20px!important}
.td-sheets tfoot td{border-radius:0!important}
.td-sheets .d-wk{display:flex;align-items:center;gap:6px;padding:10px 14px 12px 20px}
.td-sheets .d-wk legend{float:left;margin-right:auto;font-weight:700}
.td-sheets .d-wk label{border-radius:14px}
.td-sheets .d-wk span{display:grid;place-items:center;width:44px;height:44px;border-radius:14px;background:var(--surface-sunken);font-weight:800}
.td-sheets .d-wk :checked+span{background:var(--primary);color:var(--primary-foreground)}
.td-slides{--deck:var(--pop-p);--dki:var(--pink-deep)}
.td-slides:has(.d-c2:checked){--deck:var(--pop-b);--dki:var(--blue-deep)}
.td-slides:has(.d-c3:checked){--deck:var(--pop-y);--dki:var(--yellow-deep)}
.td-slides .d-sw label{width:44px;height:44px;display:grid;place-items:center;border-radius:99px}
.td-slides .d-sw label::before{content:"";width:26px;height:26px;border-radius:99px;background:light-dark(var(--k),var(--ki));box-shadow:0 0 0 2px var(--ki)}
.td-slides .d-sw label:has(:checked)::before{box-shadow:0 0 0 3px var(--surface),0 0 0 6px var(--foreground)}
.td-slides .d-stg{margin:0 14px;border-radius:20px;overflow:hidden;background:var(--deck);color:var(--pop-ink);transition:background-color .28s}
.td-slides .d-tr{display:flex;transition:translate .36s var(--ease,ease)}
.td-slides:has(.d-p2:checked) .d-tr{translate:-100% 0}
.td-slides:has(.d-p3:checked) .d-tr{translate:-200% 0}
.td-slides .d-s{flex:0 0 100%;aspect-ratio:16/10;padding:7%;position:relative;overflow:hidden;visibility:hidden;transition:visibility .36s}
.td-slides:has(.d-p1:checked) .d-s1,.td-slides:has(.d-p2:checked) .d-s2,.td-slides:has(.d-p3:checked) .d-s3{visibility:visible}
.td-slides .d-s b{display:block;font-size:clamp(28px,10.4cqi,62px);line-height:.95;letter-spacing:-.04em;font-weight:800;max-width:9em;text-wrap:balance}
.td-slides .d-s2 b{max-width:6.4em}
.td-slides .d-s small{font-size:15px;font-weight:700;color:inherit;display:block;margin-top:10px}
.td-slides .d-crew{position:absolute;left:7%;right:7%;bottom:0;display:flex;justify-content:space-between}
.td-slides .d-crew .d-bean{height:25cqi;margin:0 -1cqi}
.td-slides .d-s2 svg{position:absolute;right:6%;bottom:0;width:62%;color:var(--dki)}
.td-slides .d-s3 svg{position:absolute;right:6%;bottom:8%;width:36%;color:var(--dki)}
.td-slides .d-film{display:flex;gap:8px;padding:12px 14px 14px}
.td-slides .d-film label{border-radius:14px;flex:1}
.td-slides .d-film span{display:grid;place-items:center;height:44px;border-radius:14px;background:var(--surface-sunken);font-weight:800}
.td-slides .d-film :checked+span{background:var(--deck);color:var(--pop-ink);box-shadow:inset 0 0 0 3px var(--dki)}
.td-drive label{display:block;padding-top:112px;border-radius:30px}
.td-drive .d-fo{position:relative;z-index:1;display:flex;justify-content:space-between;align-items:center;gap:12px;min-height:104px;padding:18px 24px;border-radius:8px 28px 28px 28px;background:var(--td-folder,var(--pop-y));color:var(--pop-ink);transform-origin:50% 100%;transition:rotate .28s}
.td-drive .d-fo::before{content:"";position:absolute;left:0;top:-24px;width:24%;height:40px;background:inherit;border-radius:18px 18px 0 0;z-index:-1}
.td-drive .d-fo b{text-wrap:balance;font-size:26px;letter-spacing:-.03em;font-weight:800;line-height:1}
.td-drive .d-fo small{font-size:15px;color:inherit;font-weight:800;text-align:right;line-height:1.15}
.td-drive .d-op,.td-drive :checked~.d-fo .d-cl{display:none}
.td-drive :checked~.d-fo .d-op{display:block}
.td-drive .d-fan{position:absolute;left:0;right:0;top:6px;display:flex;justify-content:center;gap:0}
.td-drive .d-f{width:118px;height:140px;border-radius:20px;background:var(--surface);box-shadow:var(--shadow-md);padding:12px;font-weight:800;font-size:15px;margin:38px -34px 0;transition:translate .36s var(--ease,ease),rotate .36s var(--ease,ease)}
.td-drive .d-f svg{display:block;width:100%;height:64px;border-radius:12px;background:var(--k);padding:12px;margin-bottom:6px;fill:none;stroke:var(--ki);stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round}
.td-drive input:not(:checked)~.d-fan .d-f{color:transparent}
.td-drive .d-f:nth-child(1){rotate:-5deg}
.td-drive .d-f:nth-child(3){rotate:5deg}
.td-drive :checked~.d-fan .d-f:nth-child(1){translate:-52px -64px;rotate:-10deg}
.td-drive :checked~.d-fan .d-f:nth-child(2){translate:0 -74px}
.td-drive :checked~.d-fan .d-f:nth-child(3){translate:52px -60px;rotate:10deg}

@container (max-width:340px){.td-drive :checked~.d-fan .d-f:nth-child(1){translate:-28px -50px}
.td-drive :checked~.d-fan .d-f:nth-child(2){translate:0 -46px}
.td-drive :checked~.d-fan .d-f:nth-child(3){translate:28px -34px}
.td-drive .d-fan{top:0}
.td-drive .d-f{width:104px;height:124px;font-size:14px;margin-inline:-26px;padding:10px}
.td-drive .d-f svg{height:54px}
.td-drive .d-fo{padding:16px 18px}
.td-drive .d-fo b{font-size:21px}
.td-drive .d-fo small{font-size:14px}}
/* Office set and phone trio: one fragment each */
.td-office .d-row{display:grid;grid-template-columns:minmax(0,10fr) minmax(0,10fr) minmax(0,11fr);gap:clamp(12px,1.8cqi,20px);align-items:stretch}
@container (max-width:760px){.td-office .d-row{grid-template-columns:none;grid-auto-flow:column;grid-auto-columns:min(88%,330px);overflow-x:auto;scroll-snap-type:x proximity;gap:12px;padding:4px 4px 22px;margin:0 -4px;scrollbar-width:thin}
.td-office .d-row>*{scroll-snap-align:start}}
.td-office .td-slides{display:flex;flex-direction:column}
.td-office .td-slides .d-stg{flex:1;display:grid}
.td-office .td-slides .d-s{aspect-ratio:auto;min-height:180px}
/* Learn, Hive and Mind */
.td-learn{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;align-items:end;height:150px}
.td-learn span{display:flex;flex-direction:column;justify-content:flex-end;gap:2px;border-radius:18px;padding:10px 12px;font-weight:800;font-size:15px;line-height:1.15;background:var(--k);height:62px;position:relative}
.td-learn span:nth-child(2){height:84px}
.td-learn span:nth-child(3){height:100px;background:var(--surface)}
.td-learn .d-bean{height:62px;position:absolute;left:50%;translate:-50% 0;bottom:100%}
.td-learn .d-tick{color:var(--ki)}
.td-hive g{overflow:visible}
.td-hive svg{width:100%;height:165px;display:block;overflow:visible}
.td-mind{height:142px}
.td-mind>svg{position:absolute;left:30%;top:0;width:22%;height:100%;overflow:visible}
.td-mind path{fill:none;stroke:var(--purple-ink);stroke-width:5;stroke-linecap:round}
.td-mind span{position:absolute;display:flex;align-items:center;height:40px;border-radius:99px;padding:0 16px;font-weight:800;font-size:15px;background:light-dark(var(--k),var(--ki));color:var(--pop-ink);left:50%;right:0}
.td-mind .d-hub{left:0;right:auto;width:33%;justify-content:center;padding:0;height:52px;top:45px;background:var(--surface);color:var(--foreground)}
.td-mind span:nth-of-type(2){top:0}
.td-mind span:nth-of-type(3){top:51px}
.td-mind .d-sug{top:102px;background:none;color:var(--foreground);box-shadow:inset 0 0 0 3px var(--purple-ink);overflow:hidden}
.td-mind .d-bean{height:44px;margin-left:auto;align-self:flex-end}
@container(max-width:334px){
.td-mind span:not(.d-hub){padding-inline:10px;font-size:clamp(13px,5cqi,15px);line-height:1.1}
.td-mind .d-bean{display:none}
}

/* Worlds */
.td-world .hall{display:block;width:100%;max-width:none;overflow:visible}
.td-world .d-me{translate:18.9px 26.2px;transition:translate 1.1s var(--ease,ease)}
.td-world .d-me .d-bub{fill:var(--foreground)}
.td-world .d-me text{font:800 1.7px Nunito,sans-serif;fill:var(--background);text-anchor:middle}
.td-world:has(.d-w1:checked) .d-me{translate:15.6px 12.4px}
.td-world:has(.d-w2:checked) .d-me{translate:10.6px 15.3px}
.td-world:has(.d-w3:checked) .d-me{translate:5.6px 18.2px}
.td-world:has(.d-w4:checked) .d-me{translate:.6px 21.1px}
.td-world:has(.d-w5:checked) .d-me{translate:-4.4px 24px}
.td-world:has(.d-w1:checked){--row-pink:-.7px}
.td-world:has(.d-w2:checked){--row-blue:-.7px}
.td-world:has(.d-w3:checked){--row-yellow:-.7px}
.td-world:has(.d-w4:checked){--row-purple:-.7px}
.td-world:has(.d-w5:checked){--row-orange:-.7px}
.td-world:has(.d-w6:checked){--row-red:-.7px}
#edufest :is(use,.b){translate:0 var(--lift,0);transition:translate .5s cubic-bezier(.3,1.9,.5,1)}
.td-world .d-go{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.td-world .d-go legend{float:left;font-weight:800;margin-right:8px;font-size:17px}
.td-world .d-go label{border-radius:99px}
.td-world .d-go span{display:flex;align-items:center;min-height:44px;padding:0 18px;border-radius:99px;background:var(--k);font-weight:800;box-shadow:inset 0 0 0 2px var(--ki)}
.td-world .d-go :checked+span{background:var(--primary);color:var(--primary-foreground);box-shadow:none}

/* phones for the "For you" chapter */
.td-ph .d-scr{min-height:var(--td-phh,0)}
.td-trio .d-set{display:flex;justify-content:flex-end;align-items:flex-start;gap:clamp(10px,3cqi,26px)}
.td-trio .d-set>*{flex:0 1 31%}
.td-trio .d-set>:nth-child(1){margin-top:11%}
.td-trio .d-set>:nth-child(3){margin-top:18%}
@container (max-width:460px){.td-trio .d-set{justify-content:center}
.td-trio .d-set>*{flex-basis:48%;margin-top:0!important}
.td-trio .d-set>:nth-child(3){display:none}}
.td-track fieldset{display:grid;gap:3px}
.td-track .d-g1{--c:var(--blue-ink)}
.td-track .d-g2{--c:var(--orange-ink)}
.td-track .d-g3{--c:var(--purple-ink)}
.td-track .d-g4{--c:var(--green-ink)}
.td-track .d-ug{position:relative;margin:2px 4px 12px}
.td-track .d-ug svg{width:100%;overflow:visible}
.td-track path{fill:none;stroke:var(--c);stroke-width:26;transition:opacity .2s,stroke-width .2s}
.td-track path.d-bg{display:none}
.td-track .d-ug p{position:absolute;inset:0 0 18%;display:grid;place-items:center}
.td-track .d-ug b{display:none;font-size:clamp(18px,11cqi,30px);font-weight:800;letter-spacing:-.03em;white-space:nowrap}
.td-track:not(:has(:checked)) .d-t0,.td-track:has(.d-k1:checked) .d-t1,.td-track:has(.d-k2:checked) .d-t2,.td-track:has(.d-k3:checked) .d-t3,.td-track:has(.d-k4:checked) .d-t4{display:block}
.td-track:has(.d-k1:checked) path:not(.d-g1),.td-track:has(.d-k2:checked) path:not(.d-g2),.td-track:has(.d-k3:checked) path:not(.d-g3),.td-track:has(.d-k4:checked) path:not(.d-g4){opacity:.25}
.td-track:has(.d-k1:checked) path.d-g1,.td-track:has(.d-k2:checked) path.d-g2,.td-track:has(.d-k3:checked) path.d-g3,.td-track:has(.d-k4:checked) path.d-g4{stroke-width:34}
.td-track label{border-radius:14px}
.td-track label span{display:flex;align-items:center;gap:8px;min-height:44px;padding:0 10px;border-radius:14px;font-weight:700;font-size:clamp(13px,6cqi,15px);line-height:1.1}
.td-track label i{width:13px;height:13px;border-radius:5px;background:var(--c);flex:none}
.td-track label b{margin-left:auto;font-weight:800;white-space:nowrap}
.td-track :checked+span{background:var(--accent)}
.td-hp .d-h4{font-size:clamp(20px,10.5cqi,28px);letter-spacing:-.03em;line-height:1;margin:6px 2px 14px}
.td-hp label{padding:6px 10px;gap:9px;min-height:50px;border-radius:15px;margin-top:6px}
.td-hp label b{font-size:clamp(13px,6.2cqi,16px)}
.td-hp label.d-pink{background:var(--pink)}
.td-hp .d-ring{position:relative;margin:18px auto 0;width:84%}
.td-hp .d-ring svg:first-child{width:100%;overflow:visible}
.td-hp .d-ring path{fill:none;stroke-width:17;stroke-linecap:round}
.td-hp .d-bg{stroke:var(--surface-sunken)}
.td-hp .d-fg{stroke:var(--green-ink);stroke-dasharray:0 9;opacity:0;transition:stroke-dasharray .5s var(--ease,ease)}
.td-hp .d-ring .d-bean{position:absolute;left:50%;translate:-50% 0;bottom:37%;height:56%}
.td-hp .d-ring p{text-align:center;font-weight:800;font-size:17px;margin-top:8px}
.td-hp .d-ring b{display:none}
.td-hp:has(.d-h1:checked){--a:1}
.td-hp:has(.d-h2:checked){--b2:1}
.td-hp:has(.d-h3:checked){--c3:1}
.td-hp:has(input:checked) .d-fg{opacity:1;stroke-dasharray:calc(var(--a,0) + var(--b2,0) + var(--c3,0)) 9}
.td-hp:has(.d-h1:not(:checked)):has(.d-h2:not(:checked)):has(.d-h3:not(:checked)) .d-n0,.td-hp:has(.d-h1:checked):has(.d-h2:not(:checked)):has(.d-h3:not(:checked)) .d-n1,.td-hp:has(.d-h1:not(:checked)):has(.d-h2:checked):has(.d-h3:not(:checked)) .d-n1,.td-hp:has(.d-h1:not(:checked)):has(.d-h2:not(:checked)):has(.d-h3:checked) .d-n1,.td-hp:has(.d-h1:checked):has(.d-h2:checked):has(.d-h3:not(:checked)) .d-n2,.td-hp:has(.d-h1:checked):has(.d-h2:not(:checked)):has(.d-h3:checked) .d-n2,.td-hp:has(.d-h1:not(:checked)):has(.d-h2:checked):has(.d-h3:checked) .d-n2,.td-hp:has(.d-h1:checked):has(.d-h2:checked):has(.d-h3:checked) .d-n3{display:block}
.td-agenda fieldset{display:grid;grid-template-columns:repeat(3,1fr);gap:5px;margin:8px 0 12px}
.td-agenda label{border-radius:16px}
.td-agenda label span{display:grid;place-items:center;min-height:56px;border-radius:16px;background:var(--surface-sunken);font-weight:700;font-size:13px;line-height:1.1;align-content:center}
.td-agenda label b{font-size:20px;font-weight:800}
.td-agenda :checked+span{background:var(--primary);color:var(--primary-foreground)}
.td-agenda ol{display:none;gap:6px}
.td-agenda:has(.d-d1:checked) .d-l1,.td-agenda:has(.d-d2:checked) .d-l2,.td-agenda:has(.d-d3:checked) .d-l3{display:grid}
.td-agenda li{border-radius:15px;background:var(--k);padding:9px 12px;font-weight:800;font-size:clamp(13px,6.2cqi,16px);line-height:1.15;display:grid;min-height:58px;align-content:center}
.td-agenda .d-big{min-height:96px;align-content:start}
.td-agenda time{font-size:13px}

@media(prefers-reduced-motion:no-preference){
@keyframes td-in{from{scale:.82;opacity:0}
60%{scale:1.04;opacity:1}}
@keyframes td-hop{30%{translate:0 -14%}
60%{translate:0 0}
78%{translate:0 -5%}}
@keyframes td-burst{from{scale:.1;translate:0 8px;opacity:1}
55%{opacity:1}
to{scale:1.35;translate:0 52px;opacity:0}}
@keyframes td-grow{from{scale:0 1}}
.td label:has(>:checked)>.d-cf,.td-hp:not(:has(input:not(:checked))) .d-cf{display:block}
.td .d-cf::before{animation:td-burst .95s cubic-bezier(.1,.7,.3,1) both}
.td .d-cf::after{animation:td-burst 1.15s cubic-bezier(.1,.7,.3,1) both}
.us:has(.d-k-block:checked) .td-cal .d-slot .d-ev,.td .d-tc.d-star,.td-day .d-got,.td-home .d-clear span,.td-drive .d-f,.td-mira section,.td-fin .d-sum strong,.td-agenda li{animation:td-in .34s var(--ease,ease)}
.us:has(.d-k-block:checked) :is(.hall .p>circle,.hall .p>rect,.td-cal .d-bean){animation:td-wave .7s var(--ease,ease) 2}
.hall .p:nth-of-type(3n)>*{animation-delay:.12s!important}
.hall .p:nth-of-type(3n+1)>*{animation-delay:.24s!important}
@keyframes td-wave{35%{translate:0 -1.7px}
70%{translate:0 0}}
.td .d-tc.d-star .d-bean,.td-meet .d-best:has(:checked) .d-bean,.td-meet .d-sl label:has(:checked) em .d-bean,.td-mira:has(.d-k-send:checked) .d-dr .d-bean,.td-home .d-clear .d-bean,.td-day .d-got .d-bean,.td-hp:not(:has(input:not(:checked))) .d-bean{animation:td-hop .7s var(--ease,ease) .1s 2}
.td-meet .d-talk .d-bean{animation:td-hop 1.1s ease-in-out 3}
.td-meet .d-call:hover .d-talk .d-bean{animation:td-hop 1.1s ease-in-out 2}
.td .d-bars div::after{animation:td-grow .5s var(--ease,ease) both}
.td-fin:has(.d-f1:checked) .d-jar .d-w-l,.td-fin:has(.d-f2:checked) .d-jar .d-w-c,.td-fin:has(.d-f3:checked) .d-jar .d-w-p{animation:td-hop .6s var(--ease,ease);transform-box:fill-box}
}
@media(prefers-reduced-motion:reduce){.td .d-cf{display:none!important}
.td,.td *{transition:none!important}}
@media(forced-colors:active){.td label:has(>:checked){outline:3px solid Highlight}
.td .d-bean,.td-fin circle,.td-track path{forced-color-adjust:none}}

@container (max-width:185px){.td-track label span{font-size:12px;padding:0 2px;gap:5px}
.td-track label i{width:11px;height:11px}}
@container (max-width:150px){.td-track label span{flex-wrap:wrap;gap:0 5px;align-content:center}
.td-track label b{margin-left:16px}
.td-track .d-ug b{font-size:14px}
.td-hp label b{font-size:11.5px}
.td-hp label{gap:6px;padding:6px 7px}
.td-hp label>i:not(.d-cf){width:20px;height:20px;border-width:2.5px;border-radius:7px}}
@container (max-width:95px){.td-hm .td-go{padding-inline:0;font-size:13px}
.td-hm .td-go span{padding-inline:0}}
`;
