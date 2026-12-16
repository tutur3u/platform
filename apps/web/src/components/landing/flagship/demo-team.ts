import type { Copy, Locale } from './copy';
import { tick, burst, person } from './demo-art';
import { icon } from './icons';
export function teamDemos(t: Copy, locale: Locale) {
  const amount = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const usd = (value: number) => '$' + amount.format(value);
  return {
    tasks: `<div class="td td-board" role="group" aria-label="${t.demoBoardLabel}">
<div class="d-cols">
<section class="d-c1">
<div class="d-h4">${t.demoTodo}</div>
<label class="d-tc d-star d-s1" for="td-t2"><b>${t.demoTIllusfull}</b><span><small>${t.demoToday}</small>${person('kiri')}</span></label>
<div class="d-tc"><b>${t.demoTPress}</b><span><small>${t.demoD5}</small>${person('zeni')}</span></div>
<div class="d-tc"><b>${t.demoTWalk}</b><span><small>${t.demoD6}</small>${person('tavi')}</span></div></section>
<section class="d-c2">
<div class="d-h4">${t.demoDoing}</div>
<label class="d-tc d-star d-s2" for="td-t3"><b>${t.demoTIllusfull}</b><span><small>${t.demoToday}</small>${person('kiri')}</span></label>
<div class="d-tc"><b>${t.demoTLanding}</b><span><small>${t.demoD4}</small>${person('pim')}</span></div></section>
<section class="d-c3">
<div class="d-h4">${t.demoDone}</div>
<label class="d-tc d-star d-s3" for="td-t1"><b>${t.demoTIllusfull}</b><span><small>${t.demoToday}</small>${person('kiri')}</span></label>
<div class="d-tc d-dn"><b>${t.demoTRefresh}</b><span><small>${tick}</small>${person('tavi')}</span></div>
<div class="d-tc d-dn"><b>${t.demoTSocial}</b><span><small>${tick}</small>${person('oro')}</span></div>${burst}</section></div>
<div class="d-ft">
<fieldset class="td-seg"><legend class="td-sr">${t.demoTIllusfull}</legend>
<label><input type="radio" name="td-t" id="td-t1"><span>${t.demoTodo}</span></label>
<label><input type="radio" name="td-t" id="td-t2" checked><span>${t.demoDoing}</span></label>
<label><input type="radio" name="td-t" id="td-t3"><span>${t.demoDone}</span></label></fieldset>
<p class="d-beads"><span aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i></span><b class="d-n2">${t.demoBoard2}</b><b class="d-n3">${t.demoBoard3}</b></p></div></div>`,

    assistant: `<div class="td td-p td-mira" role="group" aria-label="${t.demoMiraLabel}">
<div class="d-out" aria-live="polite">
<section class="d-a1">
<p class="d-say"><span class="d-mk">${icon('mira', false)}</span><span>${t.demoMA1}</span></p><ol class="d-urg">
<li class="d-red"><b>${t.demoTMoodfull}</b><span>${t.demoOverdue}</span></li>
<li class="d-pink"><b>${t.demoTIllusfull}</b><span>15:00</span></li>
<li class="d-yellow"><b>${t.demoTCopyfull}</b><span>18:00</span></li></ol>
<p class="d-src">${icon('tasks', false)}${t.demoSrcTasks} ${icon('calendar', false)}${t.demoSrcCal}</p></section>
<section class="d-a2">
<p class="d-say"><span class="d-mk">${icon('mira', false)}</span><span>${t.demoMA2}</span></p>
<div class="d-dr">
<p>${person('zeni')}<span>${t.demoMDraft}</span></p>
<label class="td-go"><input type="checkbox" class="d-k-send"><span class="d-off">${t.demoSend}</span><span class="d-on">${tick}${t.demoSent}</span>${burst}</label></div></section>
<section class="d-a3">
<p class="d-say"><span class="d-mk">${icon('mira', false)}</span><span>${t.demoMA3}</span></p><dl class="d-bars">
<div style="--v:1"><dt>${t.demoCAds}</dt><dd>${usd(600)}</dd></div>
<div style="--v:.311"><dt>${t.demoCProofs}</dt><dd>${usd(186.5)}</dd></div>
<div style="--v:.132"><dt>${t.demoCPhoto}</dt><dd>${usd(79)}</dd></div></dl>
<p class="d-src">${icon('sheets', false)}${t.demoSrcSheets}</p></section></div>
<fieldset class="d-asks"><legend class="td-sr">${t.demoMAsks}</legend>
<label><input type="radio" name="td-m" checked class="d-q1"><span>${t.demoMQ1}</span></label>
<label><input type="radio" name="td-m" class="d-q2"><span>${t.demoMQ2}</span></label>
<label><input type="radio" name="td-m" class="d-q3"><span>${t.demoMQ3}</span></label></fieldset></div>`,

    finance: `<div class="td td-fin" role="group" aria-label="${t.demoFinLabel}">
<figure><svg class="d-jar" viewBox="0 0 360 312" aria-hidden="true"><path class="d-glass" d="M40 26V150a140 140 0 0 0 280 0V26"/>
<g class="d-w-l"><circle cx="144" cy="187" r="71"/><text x="144" y="184" class="d-big">$600</text><text x="144" y="206">${t.demoCAdsshort}</text></g>
<g class="d-w-c"><circle cx="254" cy="148" r="43.5"/><text x="254" y="148" class="d-mid">$225</text><text x="254" y="165">${t.demoCSeatsshort}</text></g>
<g class="d-w-l"><circle cx="100" cy="80" r="39.6"/><text x="100" y="80" class="d-mid">${usd(186.5)}</text><text x="100" y="96">${t.demoCProofsshort}</text></g>
<g class="d-w-p"><circle cx="243" cy="221" r="28.1"/><text x="243" y="226">${usd(94.2)}</text></g>
<g class="d-w-c"><circle cx="180" cy="94" r="25.8"/><text x="180" y="99">$79</text></g></svg></figure>
<div class="d-sd">
<p class="d-sum" aria-live="polite"><span>${t.demoFinSpent}</span><strong class="d-s0">${usd(1184.7)}</strong><strong class="d-s1">${usd(786.5)}</strong><strong class="d-s2">${usd(304)}</strong><strong class="d-s3">${usd(94.2)}</strong></p>
<fieldset><legend class="td-sr">${t.demoFinWallet}</legend>
<label><input type="radio" name="td-f" checked class="d-f0"><span><i></i>${t.demoWAll}</span></label>
<label class="d-w-l"><input type="radio" name="td-f" class="d-f1"><span><i></i>${t.demoWLaunch}</span></label>
<label class="d-w-c"><input type="radio" name="td-f" class="d-f2"><span><i></i>${t.demoWCard}</span></label>
<label class="d-w-p"><input type="radio" name="td-f" class="d-f3"><span><i></i>${t.demoWPetty}</span></label></fieldset>
<ul class="d-tx">
<li class="d-w-l"><i></i>${t.demoCAds}<b>${usd(600)}</b></li>
<li class="d-w-c"><i></i>${t.demoCSeats}<b>${usd(225)}</b></li>
<li class="d-w-l"><i></i>${t.demoCProofs}<b>${usd(186.5)}</b></li>
<li class="d-w-p"><i></i>${t.demoCLunch}<b>${usd(94.2)}</b></li>
<li class="d-w-c"><i></i>${t.demoCPhoto}<b>${usd(79)}</b></li></ul></div></div>`,

    meet: `<div class="td td-meet">
<div class="d-wrapm">
<fieldset class="d-poll"><legend>${t.demoPollQ}</legend>
<div class="d-sl">
<label class="d-best"><input type="checkbox"><span class="d-st">${person('tavi')}${person('pim')}${person('zeni')}<em>${person('kiri')}</em></span><b>09:30</b>${burst}</label>
<label><input type="checkbox"><span class="d-st">${person('tavi')}${person('pim')}<em>${person('kiri')}</em></span><b>11:00</b></label>
<label><input type="checkbox"><span class="d-st">${person('zeni')}<em>${person('kiri')}</em></span><b>16:00</b></label></div>
<p aria-live="polite"><span class="d-no">${t.demoPollTap}</span><span class="d-yes">${tick}${t.demoPollAll}</span></p></fieldset>
<div class="d-call" role="group" aria-label="${t.demoCallLabel}">
<div class="d-tiles">
<div class="d-yellow d-talk">${person('tavi')}<span><i></i>Tavi</span></div>
<div class="d-orange">${person('pim')}<span>Pim</span></div>
<div class="d-green">${person('zeni')}<span>Zeni</span></div>
<div class="d-blue d-me">${person('kiri')}<i class="d-arm"></i><strong>K</strong><span><svg class="d-mut" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 10V6a3 3 0 0 1 6 0v5M6 11a6 6 0 0 0 10 4.5M12 17.5V21M4 4l16 16"/></svg>${t.demoYou}</span></div></div>

<fieldset class="d-ctl"><legend class="td-sr">${t.demoCallCtl}</legend>
<label><input type="checkbox" class="d-k-mic" checked><span>${t.demoMic}</span></label>
<label><input type="checkbox" class="d-k-cam" checked><span>${t.demoCam}</span></label>
<label><input type="checkbox" class="d-k-hand"><span>${t.demoHand}</span></label></fieldset></div></div></div>`,

    office: `<div class="td td-office">
<div class="d-row" tabindex="0" role="region" aria-label="${t.office}">
<div class="td td-p td-docs" role="group" aria-label="${t.demoDocsLabel}">
<header>${icon('docs', false)}Docs
<fieldset><legend class="td-sr">${t.demoDocsFmt}</legend>
<label><input type="checkbox" class="d-k-b"><span><b>B</b><em class="td-sr">${t.demoBold}</em></span></label>
<label><input type="checkbox" class="d-k-i"><span><i>I</i><em class="td-sr">${t.demoItalic}</em></span></label>
<label><input type="checkbox" class="d-k-h" checked><span><mark>A</mark><em class="td-sr">${t.demoHighlight}</em></span></label></fieldset></header>
<div class="d-pg"><textarea rows="1" maxlength="48" spellcheck="false" aria-label="${t.demoDocsTitle}" placeholder="${t.demoDocsPh}">${t.demoDocsH}</textarea>
<div class="d-h5">${t.demoDocsShips}</div>
<ul class="d-dots">
<li>${t.demoDocsS1}</li>
<li>${t.demoDocsS2}</li>
<li>${t.demoDocsS3}<span class="d-cur d-blue" aria-hidden="true">Tavi</span></li></ul>
<div class="d-h5">${t.demoNoteDec}</div>
<p><span class="d-sel">${t.demoDocsSel}</span></p></div></div>
<div class="td td-p td-sheets" role="group" aria-label="${t.demoSheetsLabel}">
<header>${icon('sheets', false)}Sheets<code>=SUM(B2:B4)</code></header><table>
<thead>
<tr><th scope="col">${t.demoSheetsC}</th><th scope="col">USD</th></tr></thead>
<tbody>
<tr class="d-ads"><th scope="row">${t.demoCAds}</th><td><b class="d-v1">${t.demoSheetsA1}</b><b class="d-v2">${t.demoSheetsA2}</b><b class="d-v3">${t.demoSheetsA3}</b></td></tr>
<tr class="d-prf"><th scope="row">${t.demoCProofs}</th><td><b>${t.demoSheetsV2}</b></td></tr>
<tr class="d-pho"><th scope="row">${t.demoCPhoto}</th><td><b>${t.demoSheetsV3}</b></td></tr></tbody>
<tfoot>
<tr><th scope="row">${t.demoTotal}</th><td aria-live="polite"><b class="d-v1">${t.demoSheetsT1}</b><b class="d-v2">${t.demoSheetsT2}</b><b class="d-v3">${t.demoSheetsT3}</b></td></tr></tfoot></table>
<fieldset class="d-wk"><legend>${t.demoSheetsWk}</legend>
<label><input type="radio" name="td-a" class="d-z1" checked><span>1</span></label>
<label><input type="radio" name="td-a" class="d-z2"><span>2</span></label>
<label><input type="radio" name="td-a" class="d-z3"><span>3</span></label></fieldset></div>
<div class="td td-p td-slides" role="group" aria-label="${t.demoSlidesLabel}">
<header>${icon('slides', false)}Slides
<fieldset class="d-sw"><legend class="td-sr">${t.demoSlidesColor}</legend>
<label class="d-pink"><input type="radio" name="td-c" class="d-c1" checked><span class="td-sr">${t.demoPink}</span></label>
<label class="d-blue"><input type="radio" name="td-c" class="d-c2"><span class="td-sr">${t.demoBlue}</span></label>
<label class="d-yellow"><input type="radio" name="td-c" class="d-c3"><span class="td-sr">${t.demoYellow}</span></label></fieldset></header>
<div class="d-stg">
<div class="d-tr">
<div class="d-s d-s1"><b>${t.demoSpring}</b><small>${t.demoSlidesD}</small><span class="d-crew">${person('kiri')}${person('tavi')}${person('pim')}${person('zeni')}${person('oro')}</span></div>
<div class="d-s d-s2"><b>${t.demoSlides2}</b><svg viewBox="0 0 300 150" aria-hidden="true">
<g fill="var(--paper)" stroke="var(--day-ink)" stroke-width="7"><path d="M8 160V82a18 18 0 0 1 18-18h42a18 18 0 0 1 18 18v78"/><path d="M111 160V55a18 18 0 0 1 18-18h42a18 18 0 0 1 18 18v105"/><path d="M214 160V28a18 18 0 0 1 18-18h42a18 18 0 0 1 18 18v132"/></g><circle cx="47" cy="102" r="17" fill="currentColor"/><path d="M130 68h40M130 86h26M130 104h34M130 122h20" stroke="currentColor" stroke-width="8" stroke-linecap="round"/><path d="m236 66 12 13 23-27" fill="none" stroke="currentColor" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/></svg></div>
<div class="d-s d-s3"><b>${t.demoSlides3}</b><svg viewBox="0 0 120 70" aria-hidden="true"><path d="M14 6V30a22 22 0 0 0 44 0V6M66 6V30a22 22 0 0 0 44 0V6" fill="none" stroke="currentColor" stroke-width="13" stroke-linecap="round"/></svg></div></div></div>
<fieldset class="d-film"><legend class="td-sr">${t.demoSlidesPick}</legend>
<label><input type="radio" name="td-s" class="d-p1" checked><span>1</span></label>
<label><input type="radio" name="td-s" class="d-p2"><span>2</span></label>
<label><input type="radio" name="td-s" class="d-p3"><span>3</span></label></fieldset></div></div></div>`,

    drive: `<div class="td td-drive" role="group" aria-label="${t.demoDriveLabel}">
<label><input type="checkbox"><span class="d-fan" aria-hidden="true"><span class="d-f d-pink"><svg viewBox="0 0 24 24"><circle cx="8.5" cy="9" r="2"/><path d="m4 18 5-5 3.5 3.5L16 12l4 5"/></svg>${t.demoDriveF1}</span><span class="d-f d-blue"><svg viewBox="0 0 24 24"><path d="M7 4v8a5 5 0 0 0 10 0V4"/></svg>${t.demoDriveF2}</span><span class="d-f d-green"><svg viewBox="0 0 24 24"><path d="M5 8h14M5 12h14M5 16h8"/></svg>${t.demoDriveF3}</span></span><span class="d-fo"><b>${t.demoDriveN}</b><small class="d-cl">${t.demoDriveOpen}</small><small class="d-op">${t.demoDriveClose}</small></span></label></div>`,
  };
}
