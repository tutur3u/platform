export const previewStyles = `
.td,.td *{box-sizing:border-box;margin:0;min-width:0}
.td{--k:var(--gray);--ki:var(--gray-ink);--kc:var(--surface-sunken);--pop-y:var(--yellow-pop);--pop-p:var(--pink-pop);--pop-b:var(--blue-pop);--pop-g:var(--green-pop);--pop-ink:var(--day-ink);container-type:inline-size;position:relative;width:100%;color:var(--foreground);font:400 15px/1.4 Nunito,ui-rounded,system-ui,sans-serif;text-align:left}
.td :is(ul,ol){list-style:none;padding:0;gap:0;grid-template-columns:none}
.td p{margin:0;max-width:none;color:inherit}
.td fieldset{border:0;padding:0}
.td :is(.d-h4,.d-h5){font-weight:800;letter-spacing:-.015em;line-height:1.15}
.td .d-h4{font-size:22px}
.td .d-h5{font-size:15px}
.td small{font-size:13px;font-weight:600;color:var(--muted-foreground)}
.td .d-pink{--k:var(--pink);--ki:var(--pink-ink);--kc:var(--pink-calm)}
.td .d-blue{--k:var(--blue);--ki:var(--blue-ink);--kc:var(--blue-calm)}
.td .d-green{--k:var(--green);--ki:var(--green-ink);--kc:var(--green-calm)}
.td .d-purple{--k:var(--purple);--ki:var(--purple-ink);--kc:var(--purple-calm)}
.td .d-orange{--k:var(--orange);--ki:var(--orange-ink);--kc:var(--orange-calm)}
.td .d-yellow{--k:var(--yellow);--ki:var(--yellow-ink);--kc:var(--yellow-calm)}
.td .d-teal{--k:var(--teal);--ki:var(--teal-ink);--kc:var(--teal-calm)}
.td .d-red{--k:var(--red);--ki:var(--red-ink);--kc:var(--red-calm)}
.td-sr{position:absolute!important;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.td-p{background:var(--surface);border-radius:28px;box-shadow:var(--shadow-lg)}
/* native inputs stretch over their label, so focus, touch and label clicks all land on the same shape */
.td label{position:relative;cursor:pointer;-webkit-tap-highlight-color:transparent}
.td label>input{position:absolute;inset:0;width:100%;height:100%;opacity:0;margin:0;cursor:pointer;z-index:2}
.td label:has(>input:focus-visible){outline:3px solid var(--ring);outline-offset:3px}
.td summary:focus-visible,.td textarea:focus-visible{outline:3px solid var(--ring);outline-offset:1px}
.td label:active{translate:0 1px}
/* people: the Worlds pawns, up close. Pastel skin and deep ink in both themes */
.td .d-bean{display:inline-block;width:auto;height:30px;flex:none;vertical-align:bottom;overflow:hidden}
.d-bean{--h:var(--s);--b:color-mix(in oklab,var(--k),var(--s) 42%)}
.d-kiri-avatar{--h:var(--pink-deep);--b:var(--pink-ink)}
.d-bean.d-kiri,.d-kiri-avatar{--k:var(--pink-pastel);--s:var(--pink-deep)}
.d-bean.d-tavi{--k:var(--blue-pastel);--s:var(--blue-deep)}
.d-bean.d-pim{--k:var(--green-pastel);--s:var(--green-deep)}
.d-bean.d-zeni{--k:var(--purple-pastel);--s:var(--purple-deep)}
.d-bean.d-oro{--k:var(--orange-pastel);--s:var(--orange-deep)}
.td .d-ic{width:18px;height:18px;flex:none;display:inline-block;vertical-align:-4px}
.td .d-mk{display:grid;place-items:center;width:34px;height:34px;border-radius:99px;background:var(--blue);color:var(--blue-ink);flex:none}
.td .d-mk svg{width:21px;height:21px;display:block}
.td .d-tick{width:16px;height:16px;display:inline-block;vertical-align:-2px;fill:none;stroke:currentColor;stroke-width:3;stroke-linecap:round;stroke-linejoin:round}
.td-go{display:inline-flex;align-items:center;justify-content:center;min-height:46px;padding:0 22px;border-radius:99px;background:var(--primary);color:var(--primary-foreground);font-weight:800;font-size:16px;transition:background-color .18s,color .18s}
.td-go .d-on{display:none;gap:6px;align-items:center}
.td-go:has(:checked){background:var(--green);color:var(--green-ink)}
.td-go:has(:checked) .d-on{display:flex}
.td-go:has(:checked) .d-off{display:none}
.td .d-say{display:flex;gap:12px;font-size:17px;line-height:1.4;font-weight:600}
.td .d-say>span+span{padding-top:4px}
.td .d-dots li{padding-left:18px;position:relative}
.td .d-dots li::before{content:"";position:absolute;left:3px;top:.52em;width:7px;height:7px;border-radius:9px;background:var(--pink-ink)}
/* confetti: one element, twenty pieces, once */
.td .d-cf{display:none;position:absolute;left:50%;top:50%;width:0;height:0;z-index:5;pointer-events:none}
.td .d-cf::before,.td .d-cf::after{content:"";position:absolute;width:9px;height:9px;border-radius:3px;background:var(--pink-ink);box-shadow:-70px -48px var(--blue-ink),-44px -78px var(--yellow-ink),-8px -92px var(--green-ink),34px -84px var(--purple-ink),66px -56px var(--orange-ink),84px -18px var(--pink-ink),-88px -10px var(--teal-ink),18px -50px var(--yellow-ink),-26px -40px var(--pink-ink)}
.td .d-cf::after{border-radius:9px;width:7px;height:7px;rotate:38deg}

/* phone */
.td-ph{filter:drop-shadow(0 18px 22px var(--scrim))}
.td-ph .d-scr{position:relative;background:var(--background);border:clamp(6px,3.4cqi,10px) solid var(--day-ink);border-radius:clamp(26px,15cqi,46px);padding:clamp(24px,13cqi,38px) clamp(8px,5.4cqi,18px) 20px;overflow:hidden;box-shadow:inset 0 0 0 1px light-dark(transparent,var(--border));outline:1px solid light-dark(transparent,var(--border-strong))}
.td-ph .d-scr::before{content:"";position:absolute;left:50%;top:clamp(7px,4cqi,12px);width:26%;height:clamp(8px,5.2cqi,15px);translate:-50% 0;border-radius:99px;background:var(--day-ink)}
.td-ph header{font-weight:800;font-size:18px;letter-spacing:-.02em;display:flex;align-items:center;gap:8px;margin-bottom:10px}

/* hero: Mira */
.td-hm{filter:none}
.td-hm .d-scr{padding-bottom:84px}
.td-hm .d-need{display:grid;gap:5px}
.td-hm .d-need li{display:flex;justify-content:space-between;gap:6px;align-items:center;border-radius:12px;padding:7px 10px;font-size:12.5px;line-height:1.2;background:var(--kc)}
.td-hm .d-need b{font-weight:800}
.td-hm .d-need span{font-weight:700;white-space:nowrap}
.td-hm .d-r{--kc:var(--red-calm)}
.td-hm .d-r span{color:var(--red-ink)}
.td-hm .d-p{--kc:var(--pink)}
.td-hm .d-y{--kc:var(--yellow-calm)}
.td-hm .d-ask{margin:12px 2px 10px;font-size:14.5px;line-height:1.3}
.td-hm .d-ask b{font-weight:800}
.td-hm .td-go{width:100%;padding:0 8px;font-size:15px}
.td-hm .d-res{font-size:13px;line-height:1.3;font-weight:600;text-align:center;text-wrap:balance;margin-top:8px;visibility:hidden}
.td-hm:has(.d-k-block:checked) .d-res{visibility:visible}
@container (max-width:165px){.td-hm .d-need,.td-hm .d-ask span,.td-hm .d-res{display:none}
.td-hm header{justify-content:center;gap:4px;font-size:15px}
.td-hm .d-mk{width:24px;height:24px}
.td-hm .d-ask{text-align:center;font-size:15px;margin:8px 0}
.td-hm .td-go{font-size:14px;min-height:44px;padding-inline:2px;white-space:nowrap}
.td-hm .d-scr{padding-bottom:70px}}
/* hero: Calendar */
.td-cal{--row:clamp(17px,5.7cqi,24px);--g:30px;background:var(--surface);border-radius:clamp(18px,6cqi,28px) clamp(18px,6cqi,28px) 0 0;padding:12px 10px 60px 4px;box-shadow:var(--shadow-lg)}
.td-cal .d-days{display:grid;grid-template-columns:var(--g) repeat(3,1fr);gap:5px;font-size:13px;font-weight:700}
.td-cal .d-days span{display:flex;align-items:baseline;gap:5px;justify-content:center;height:34px;line-height:34px;border-radius:99px}
.td-cal .d-days b{font-size:18px;font-weight:800}
.td-cal .d-now{background:var(--primary);color:var(--primary-foreground)}
.td-cal .d-grid{display:grid;grid-template:repeat(13,var(--row))/var(--g) repeat(3,1fr);gap:0 5px;margin-top:8px}
.td-cal .d-h{grid-area:var(--r)/1;font-size:12px;font-weight:700;color:var(--muted-foreground);text-align:right;padding-right:5px;line-height:1;translate:0 -2px}
.td-cal .d-ev{white-space:normal;border-radius:11px;background:var(--k);color:var(--foreground);padding:6px 8px;font-size:clamp(11.5px,3.3cqi,13.5px);line-height:1.12;font-weight:800;position:relative;overflow:hidden;margin-bottom:3px}
.td-cal .d-grid>:not(.d-h){grid-area:var(--r)/var(--c)/span var(--n)}
.td-cal .d-ev .d-bean{position:absolute;right:4px;bottom:0;height:38px}
.td-cal .d-slot{display:grid;margin-bottom:3px;border-radius:11px;background:repeating-linear-gradient(135deg,var(--pink-calm) 0 7px,transparent 7px 14px);box-shadow:inset 0 0 0 2px var(--pink-ink)}
.td-cal .d-slot>*{grid-area:1/1;margin:0}
.td-cal .d-free{place-self:center;font-weight:800;font-size:13px;color:var(--pink-ink);background:var(--surface);border-radius:99px;padding:1px 10px}
.td-cal .d-slot .d-ev{display:none}
.us:has(.d-k-block:checked) .td-cal .d-slot{box-shadow:none}
.us:has(.d-k-block:checked) .td-cal .d-free{display:none}
.us:has(.d-k-block:checked) .td-cal .d-slot .d-ev{display:block;background:var(--pop-p);color:var(--pop-ink)}
@container (max-width:340px){.td-cal .d-ev .d-bean{display:none}
.td-cal .d-ev{padding:4px 5px;white-space:normal;line-height:1.05;font-size:11px}}

@container (max-width:245px){
  .td-cal{padding:8px 6px}
  .td-cal :is(.d-days,.d-grid){grid-template-columns:minmax(0,1fr);gap:0}
  .td-cal .d-days>:not(.d-now),.td-cal .d-grid>.d-h,.td-cal .d-grid>.outside{display:none}
  .td-cal .d-grid>:not(.d-h){grid-column:1}
  .td-cal .d-days .d-now{height:26px;line-height:26px}
  .td-cal .d-grid>.d-slot{grid-row:7/span 3}
  .td-cal .d-grid>.d-ev:not(.outside){display:flex;align-items:center;justify-content:center;text-align:center;font-size:12px;line-height:1.1;padding:2px}
  .td-cal .d-grid>.morning{grid-row:1/span 3}
  .td-cal .d-grid>.lunch{grid-row:4/span 3}
  .td-cal .d-grid>.afternoon{grid-row:10/span 3}
}
 /* story: notes */
.td-note .d-in{padding:clamp(22px,6cqi,34px)}
.td-note{font-size:17px}
.td-note .d-h4{font-size:28px}
.td-note .d-h5{font-size:18px;margin:22px 0 8px}
.td-note .d-who{display:flex;flex-wrap:wrap;row-gap:6px;align-items:flex-end;margin-top:12px;border-bottom:3px solid var(--border);font-size:15px;color:var(--muted-foreground);font-weight:600}
.td-note .d-who .d-bean{height:38px;margin-right:-5px}
.td-note .d-who span{margin:0 0 8px 16px}
.td .d-chip{border-radius:20px;background:var(--surface-sunken);margin-top:8px;overflow:hidden}
.td .d-chip[open]{background:var(--yellow)}
.td .d-chip.d-star[open]{background:var(--pink)}
.td .d-chip summary{display:flex;align-items:center;gap:9px;min-height:50px;padding:0 14px;cursor:pointer;list-style:none;border-radius:20px;font-size:16px;line-height:1.2}
.td .d-chip summary::-webkit-details-marker{display:none}
.td .d-chip summary b{flex:1;font-weight:800}
.td .d-chip .d-bean{align-self:flex-end;height:36px}
.td .d-chip dl{display:grid;gap:8px;margin:0 8px 8px;padding:14px 16px;border-radius:14px;background:light-dark(color-mix(in srgb,var(--surface) 72%,transparent),color-mix(in srgb,var(--background) 42%,transparent));font-size:15px}
.td .d-chip dl div{display:flex;justify-content:space-between;gap:12px}
.td .d-chip dt{font-weight:600}
.td .d-chip dd{font-weight:800;text-align:right}
/* story: home */
.td-home{display:grid;grid-template-columns:minmax(0,4fr) minmax(0,6fr);overflow:visible}
.td-home .d-ag{background:var(--pop-y);color:var(--pop-ink);border-radius:28px 0 0 28px;padding:26px 22px}
.td-home .d-ag .d-h4{font-size:26px}
.td-home .d-ag li{display:grid;margin-top:16px;font-weight:800;font-size:16px;line-height:1.2;padding-left:16px;position:relative}
.td-home .d-ag li::before{content:"";position:absolute;left:0;inset-block:2px;width:6px;border-radius:9px;background:var(--pop-ink)}
.td-home time,.td-agenda time{font-weight:700;font-size:14px}
.td-home .d-tk{padding:26px 22px 22px;position:relative}
.td-home legend{float:left;width:100%;font-weight:800;font-size:20px;letter-spacing:-.015em;margin-bottom:12px}
.td-home label,.td-hp label{clear:both;display:flex;align-items:center;gap:12px;min-height:56px;padding:8px 14px;border-radius:18px;margin-top:8px;background:var(--kc);transition:background-color .18s}
.td-home label.d-star{background:var(--pink)}
.td-home label b,.td-hp label b{font-weight:800;font-size:16px;line-height:1.2;display:block}
.td-home label small{color:var(--foreground)}
.td-home label.d-red small{color:var(--red-ink)}
.td-home label>i:not(.d-cf),.td-hp label>i:not(.d-cf){width:26px;height:26px;border-radius:10px;border:3px solid var(--ki);flex:none;background:no-repeat center/18px;transition:background-color .18s}
.td-home label:has(:checked)>i:not(.d-cf),.td-hp label:has(:checked)>i:not(.d-cf){background-color:var(--ki);background-image:linear-gradient(var(--surface),var(--surface));-webkit-mask:none;clip-path:none;position:relative}
.td-home label:has(:checked)>i:not(.d-cf),.td-hp label:has(:checked)>i:not(.d-cf){background-image:none}
.td-home label:has(:checked)>i:not(.d-cf)::after,.td-hp label:has(:checked)>i:not(.d-cf)::after{content:"";position:absolute;left:6px;top:1px;width:8px;height:13px;border:solid var(--surface);border-width:0 3px 3px 0;border-radius:1px;rotate:42deg}
.td-home label:has(:checked) b,.td-hp label:has(:checked) b{text-decoration:line-through;text-decoration-thickness:2px}
.td-home .d-clear{height:0}
.td-home .d-clear span{display:none;position:absolute;inset:auto 14px -26px auto;align-items:center;gap:8px;background:var(--green);border-radius:99px;padding:0 20px 0 14px;height:48px;font-weight:800;box-shadow:var(--shadow-md)}
.td-home .d-clear .d-bean{height:46px;align-self:flex-end}
.td-home .d-tk:not(:has(input:not(:checked))) .d-clear span{display:flex}
@container (max-width:460px){.td-home .d-ag,.td-home .d-tk{grid-column:1/-1;border-radius:28px 28px 0 0}
.td-home .d-tk{border-radius:0;padding:18px 16px 16px}
.td-home .d-ag{padding:16px 22px;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px 14px}
.td-home .d-ag .d-h4{font-size:24px}
.td-home .d-ag ol{flex:none}
.td-home .d-ag li{margin:0;font-size:15px}
.td-home .d-ag li+li{display:none}}
@container (max-width:460px){.td-note .d-in{padding:22px}
.td-note .d-dec{display:none}
.td-note .d-h4{font-size:24px}
.td-note .d-h5{margin-top:18px}}
/* story: Mira and the day */
.td-day{padding:clamp(20px,4.6cqi,32px)}
.td-day .d-rule{margin:24px 0 18px}
.td-day .d-rule ol{display:grid;grid-template-columns:repeat(18,minmax(0,1fr));height:86px;border-radius:22px;background:var(--surface-sunken);padding:6px 0}
.td-day .d-rule li{grid-area:1/var(--a)/2/var(--z);margin:0 2px;border-radius:17px;background:var(--k);display:grid;place-items:center;text-align:center;font-weight:800;font-size:clamp(12px,2.3cqi,14px);line-height:1.12;overflow:hidden;padding:0 4px}
.td-day .d-rule .d-gap{background:none;box-shadow:inset 0 0 0 3px var(--pink-ink);color:var(--pink-ink);font-size:17px}
.td-day .d-got{display:none}
.follow:not(:has(#tick:checked)) .td-day:has(.d-k-day:checked) .d-gap{background:var(--pop-p);box-shadow:none;color:var(--pop-ink);font-size:clamp(12px,2.3cqi,15px)}
.follow:not(:has(#tick:checked)) .td-day:has(.d-k-day:checked) .d-gap .d-free{display:none}
.follow:not(:has(#tick:checked)) .td-day:has(.d-k-day:checked) .d-got{display:grid;justify-items:center;align-self:end;gap:3px}
.td-day .d-got i{font-style:normal}
.td-day .d-got .d-bean{height:42px;order:2}
.td-day .d-hrs{display:grid;grid-template-columns:repeat(18,minmax(0,1fr));font-size:13px;font-weight:700;color:var(--muted-foreground);padding-top:5px}
.td-day .d-hrs span{grid-column:span 4;white-space:nowrap;text-indent:2px}
.td-day .d-hrs span:last-child{grid-column:span 2}
.td-day .d-act{display:flex;align-items:center;flex-wrap:wrap;gap:8px 16px}
.td-day .d-res span{display:none;font-weight:600}
.follow:not(:has(#tick:checked)) .td-day:has(.d-k-day:checked) .d-res span{display:block}
@container (max-width:660px){.td-day .d-rule li>span:not(.d-got){writing-mode:vertical-rl;rotate:180deg}
.td-day .d-rule ol{height:128px}
.td-day .d-got i{writing-mode:vertical-rl;rotate:180deg;font-size:min(1em,13px)}
.td-day .d-got .d-bean{height:28px}
.td-day .d-rule li:not(.d-gap){padding:4px 0}
.td-day .d-rule .d-gap{font-size:15px}}
`;
