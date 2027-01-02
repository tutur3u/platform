import type { Copy } from './copy';
import { tick, burst, person } from './demo-art';
import { icon } from './icons';
export function personalDemos(t: Copy) {
  return {
    heroMira: `<div class="td td-ph td-hm" role="group" aria-label="${t.demoHmLabel}">
<div class="d-scr">
<header><span class="d-mk">${icon('mira', false)}</span>Mira</header>
<ul class="d-need">
<li class="d-r"><b>${t.demoTMoodshort}</b><span>${t.demoOverdue}</span></li>
<li class="d-p"><b>${t.demoEIllusshort}</b><span>15:00</span></li>
<li class="d-y"><b>${t.demoTCopy}</b><span>18:00</span></li></ul>
<p class="d-ask"><b>${t.demoHmFree}</b> <span>${t.demoHmAsk}</span></p>
<label class="td-go"><input type="checkbox" class="d-k-block" id="td-block"><span class="d-off">${t.demoHmYes}</span><span class="d-on">${tick}${t.demoHmBooked}</span>${burst}</label>
<p class="d-res" aria-live="polite">${t.demoHmDone}</p>
</div></div>`,

    heroCalendar: `<div class="td td-cal" role="group" aria-label="${t.demoCalLabel}">
<div class="d-days" aria-hidden="true"><i></i><span>${t.demoWed}<b>2</b></span><span class="d-now">${t.demoThu}<b>3</b></span><span>${t.demoFri}<b>4</b></span></div>
<div class="d-grid"><span class="d-h" style="--r:1">09</span><span class="d-h" style="--r:5">11</span><span class="d-h" style="--r:9">13</span>
<div class="d-ev outside d-purple" style="--c:2;--r:3;--n:3">${t.demoEPalette}</div>
<div class="d-ev outside d-orange" style="--c:2;--r:7;--n:2">${t.demoELunchpim}</div>
<div class="d-ev outside d-red" style="--c:2;--r:10;--n:3">${t.demoNoteTitle}</div>
<div class="d-ev morning d-blue" style="--c:3;--r:2;--n:2">${t.demoEReview}</div>
<div class="d-ev lunch d-orange" style="--c:3;--r:7;--n:2">${t.demoELunchzeni}</div>
<label class="d-slot" for="td-block" style="--c:3;--r:9;--n:3"><span class="d-free">${t.demoCalFree}</span><span class="d-ev d-pink">${t.demoEIllusshort}${person('kiri')}</span></label>
<div class="d-ev afternoon d-teal" style="--c:3;--r:12;--n:2">${t.demoERehearsal}</div>
<div class="d-ev outside d-green" style="--c:4;--r:4;--n:2">${t.demoECopypass}</div>
<div class="d-ev outside d-orange" style="--c:4;--r:7;--n:2">${t.demoELunchoro}</div>
<div class="d-ev outside d-blue" style="--c:4;--r:9;--n:4">${t.demoEUsability}${person('pim')}</div><i class="d-line" style="--c:3;--r:1;--n:13" aria-hidden="true"></i></div></div>`,

    notes: `<article class="td td-p td-note" aria-label="${t.demoNoteLabel}">
<div class="d-in">
<div class="d-h4">${t.demoNoteTitle}</div>
<p class="d-who">${person('kiri')}${person('tavi')}${person('pim')}${person('zeni')}${person('oro')}<span>${t.demoNoteWhen}</span></p>
<div class="d-dec">
<div class="d-h5">${t.demoNoteDec}</div>
<ul class="d-dots">
<li>${t.demoNoteD1}</li>
<li>${t.demoNoteD2}</li></ul></div>
<div class="d-h5">${t.demoNoteFu}</div>
<details class="d-chip d-star" open name="td-fu"><summary>${icon('tasks', false)}<b>${t.demoTIllusfull}</b>${person('kiri')}</summary><dl>
<div><dt>${t.demoFDue}</dt><dd>${t.demoFDue1}</dd></div>
<div><dt>${t.demoFProj}</dt><dd>${t.demoSpring}</dd></div>
<div><dt>${t.demoFWait}</dt><dd>Tavi</dd></div></dl></details>
<details class="d-chip" name="td-fu"><summary>${icon('tasks', false)}<b>${t.demoTCopyfull}</b>${person('kiri')}</summary><dl>
<div><dt>${t.demoFDue}</dt><dd>${t.demoFDue2}</dd></div>
<div><dt>${t.demoFProj}</dt><dd>${t.demoSpring}</dd></div>
<div><dt>${t.demoFWait}</dt><dd>Oro</dd></div></dl></details>
</div></article>`,

    today: `<div class="td td-p td-home" role="group" aria-label="${t.demoHomeLabel}">
<div class="d-ag">
<div class="d-h4">${t.demoHomeToday}</div><ol>
<li class="d-blue"><time>09:30</time>${t.demoEReview}</li>
<li class="d-teal"><time>14:30</time>${t.demoERehearsal}</li>
<li class="d-yellow"><time>16:30</time>${t.demoEPress}</li></ol></div>
<fieldset class="d-tk"><legend>${t.demoHomeDue}</legend>
<label class="d-red"><input type="checkbox"><i></i><span><b>${t.demoTMoodfull}</b><small>${t.demoOverdue}</small></span></label>
<label class="d-pink d-star"><input type="checkbox" id="tick"><i></i><span><b>${t.demoTIllusfull}</b><small>15:00</small></span>${burst}</label>
<label class="d-yellow"><input type="checkbox"><i></i><span><b>${t.demoTCopyfull}</b><small>18:00</small></span></label>
<p class="d-clear" aria-live="polite"><span>${person('kiri')}${t.demoHomeClear}</span></p></fieldset></div>`,

    schedule: `<div class="td td-p td-day" role="group" aria-label="${t.demoDayLabel}">
<p class="d-say"><span class="d-mk">${icon('mira', false)}</span><span class="before-review">${t.demoDaySay}</span><span class="after-review">${t.timeBack}</span></p>
<div class="d-rule"><ol>
<li class="d-blue" style="--a:2;--z:4"><span>${t.demoEReview}</span></li>
<li class="d-orange" style="--a:7;--z:9"><span>${t.demoLunch}</span></li>
<li class="d-gap" style="--a:9;--z:12"><span class="d-free">${t.demoCalFree}</span><span class="d-got">${person('kiri')}<i>${t.demoEIllusshort}</i></span></li>
<li class="d-teal" style="--a:12;--z:14"><span>${t.demoERehearsalshort}</span></li>
<li class="d-yellow" style="--a:16;--z:18"><span>${t.demoMind2}</span></li></ol>
<div class="d-hrs" aria-hidden="true"><span>09</span><span>11</span><span>13</span><span>15</span><span>17</span></div></div>
<span class="after-review finished">${tick}${t.taskComplete}</span><div class="d-act before-review">
<label class="td-go"><input type="checkbox" class="d-k-day"><span class="d-off">${t.demoDayYes}</span><span class="d-on">${tick}${t.demoDayOn}</span>${burst}</label>
<p class="d-res" aria-live="polite"><span>${t.demoDayDone}</span></p></div></div>`,

    personal: `<div class="td td-trio">
<div class="d-set">
<div class="td td-ph td-track" role="group" aria-label="${t.demoTrackLabel}">
<div class="d-scr">
<header>${t.demoTrackH}</header>
<div class="d-ug"><svg viewBox="0 0 200 196" aria-hidden="true"><path class="d-bg" d="M26 14V100a74 74 0 0 0 148 0V14"/><path pathLength="325" class="d-g1" style="stroke-dasharray:107 400;stroke-dashoffset:-0" d="M26 14V100a74 74 0 0 0 148 0V14"/><path pathLength="325" class="d-g2" style="stroke-dasharray:92 400;stroke-dashoffset:-110" d="M26 14V100a74 74 0 0 0 148 0V14"/><path pathLength="325" class="d-g3" style="stroke-dasharray:67 400;stroke-dashoffset:-205" d="M26 14V100a74 74 0 0 0 148 0V14"/><path pathLength="325" class="d-g4" style="stroke-dasharray:47 400;stroke-dashoffset:-275" d="M26 14V100a74 74 0 0 0 148 0V14"/></svg>
<p aria-live="polite"><b class="d-t0">5h 25m</b><b class="d-t1">1h 50m</b><b class="d-t2">1h 35m</b><b class="d-t3">1h 10m</b><b class="d-t4">50m</b></p></div>
<fieldset><legend class="td-sr">${t.demoTrackPick}</legend>
<label class="d-g1"><input type="radio" name="td-k" class="d-k1"><span><i></i>${t.demoKDesign}<b>1h 50m</b></span></label>
<label class="d-g2"><input type="radio" name="td-k" class="d-k2"><span><i></i>${t.demoKWriting}<b>1h 35m</b></span></label>
<label class="d-g3"><input type="radio" name="td-k" class="d-k3"><span><i></i>${t.demoKMeet}<b>1h 10m</b></span></label>
<label class="d-g4"><input type="radio" name="td-k" class="d-k4"><span><i></i>${t.demoKDev}<b>50m</b></span></label></fieldset></div></div>
<div class="td td-ph td-hp" role="group" aria-label="${t.demoHpLabel}">
<div class="d-scr">
<div class="d-h4">${t.demoHpHi}</div>
<fieldset><legend class="td-sr">${t.demoHomeDue}</legend>
<label class="d-red"><input type="checkbox" class="d-h1"><i></i><b>${t.demoTMood}</b></label>
<label class="d-pink"><input type="checkbox" class="d-h2"><i></i><b>${t.demoEIllusshort}</b></label>
<label class="d-yellow"><input type="checkbox" class="d-h3"><i></i><b>${t.demoTCopy}</b></label></fieldset>
<div class="d-ring"><svg viewBox="0 0 120 96" aria-hidden="true"><path class="d-bg" d="M18 12V42a42 42 0 0 0 84 0V12"/><path class="d-fg" pathLength="3" d="M18 12V42a42 42 0 0 0 84 0V12"/></svg>${person('kiri')}
<p aria-live="polite"><b class="d-n0">${t.demoHp0}</b><b class="d-n1">${t.demoHp1}</b><b class="d-n2">${t.demoHp2}</b><b class="d-n3">${t.demoHp3}</b></p>${burst}</div></div></div>
<div class="td td-ph td-agenda" role="group" aria-label="${t.demoAgLabel}">
<div class="d-scr">
<fieldset><legend class="td-sr">${t.demoAgDay}</legend>
<label><input type="radio" name="td-d" class="d-d1" checked><span>${t.demoThu}<b>3</b></span></label>
<label><input type="radio" name="td-d" class="d-d2"><span>${t.demoFri}<b>4</b></span></label>
<label><input type="radio" name="td-d" class="d-d3"><span>${t.demoSat}<b>5</b></span></label></fieldset>
<ol class="d-l1">
<li class="d-blue"><time>09:30</time>${t.demoEReview}</li>
<li class="d-orange"><time>12:00</time>${t.demoELunchzeni}</li>
<li class="d-pink"><time>13:00</time>${t.demoEIllus}</li>
<li class="d-teal"><time>14:30</time>${t.demoERehearsal}</li></ol><ol class="d-l2">
<li class="d-green"><time>10:30</time>${t.demoECopypass}</li>
<li class="d-orange"><time>12:00</time>${t.demoELunchoro}</li>
<li class="d-blue d-big"><time>13:00</time>${t.demoEUsability}</li></ol><ol class="d-l3">
<li class="d-red d-big"><time>10:00</time>${t.demoEQa}</li>
<li class="d-orange"><time>12:00</time>${t.demoELunchtavi}</li>
<li class="d-teal"><time>13:30</time>${t.demoEHandoff}</li></ol></div></div></div></div>`,
  };
}
