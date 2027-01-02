import type { Copy } from './copy';
import { crowd } from './crowd';
import { tick, person } from './demo-art';

export function worldDemos(t: Copy) {
  return {
    worlds: `<div class="td td-world" role="group" aria-label="${t.demoWorldLabel}"><div class="ground"><svg class="hall" viewBox="-30 -4 68 44" role="img" aria-label="${t.hallAlt}"><use href="#edufest"/></svg>${crowd}<svg class="hall me" viewBox="-30 -4 68 44" aria-hidden="true"><g class="d-me"><ellipse rx="1.3" ry=".6" class="sh"/>
<g class="d-kiri-avatar" transform="translate(-2.3 -5.9) scale(.096)"><use href="#td-kiri" width="48" height="64" y="-4"/></g><path class="d-bub" d="M-2.8-10.6h5.6a1.4 1.4 0 0 1 1.4 1.4v.6a1.4 1.4 0 0 1-1.4 1.4H.8L0-6.3-.8-7.2h-2a1.4 1.4 0 0 1-1.4-1.4v-.6a1.4 1.4 0 0 1 1.4-1.4Z"/><text y="-8.3">${t.demoYou}</text></g></svg></div>
<fieldset class="d-go"><legend>${t.demoWorldGo}</legend>
<label class="d-pink"><input type="radio" name="td-w" class="d-w1"><span>${t.demoWorldR1}</span></label>
<label class="d-blue"><input type="radio" name="td-w" class="d-w2"><span>${t.demoWorldR2}</span></label>
<label class="d-yellow"><input type="radio" name="td-w" class="d-w3"><span>${t.demoWorldR3}</span></label>
<label class="d-purple"><input type="radio" name="td-w" class="d-w4"><span>${t.demoWorldR4}</span></label>
<label class="d-orange"><input type="radio" name="td-w" class="d-w5"><span>${t.demoWorldR5}</span></label>
<label class="d-red"><input type="radio" name="td-w" class="d-w6" checked><span>${t.demoWorldStage}</span></label></fieldset></div>`,

    learn: `<div class="td td-learn" role="img" aria-label="${t.demoLearnLabel}"><span class="d-pink">${tick}${t.demoLearn1}</span><span class="d-green">${tick}${t.demoLearn2}</span><span class="d-white">${person('pim')}${t.demoLearn3}</span></div>`,

    hive: `<div class="td td-hive" role="img" aria-label="${t.demoHiveLabel}"><svg class="hall" viewBox="0 0 340 165" aria-hidden="true">
<g class="b green">
<polygon class="l" points="68.0,104.8 170.0,163.6 170.0,172.1 68.0,113.3"/>
<polygon class="r" points="272.0,104.8 170.0,163.6 170.0,172.1 272.0,113.3"/>
<polygon class="t" points="170.0,46.0 272.0,104.8 170.0,163.6 68.0,104.8"/></g>
<g class="b purple">
<polygon class="l" points="136.0,28.2 170.0,47.8 170.0,85.2 136.0,65.6"/>
<polygon class="r" points="204.0,28.2 170.0,47.8 170.0,85.2 204.0,65.6"/>
<polygon class="t" points="170.0,8.6 204.0,28.2 170.0,47.8 136.0,28.2"/></g>
<g class="b pink">
<polygon class="l" points="147.9,16.3 170.0,29.0 170.0,40.9 147.9,28.2"/>
<polygon class="r" points="192.1,16.3 170.0,29.0 170.0,40.9 192.1,28.2"/>
<polygon class="t" points="170.0,3.6 192.1,16.3 170.0,29.0 147.9,16.3"/></g>
<g class="b orange">
<polygon class="l" points="187.0,72.9 231.2,98.4 231.2,120.5 187.0,95.0"/>
<polygon class="r" points="265.2,78.8 231.2,98.4 231.2,120.5 265.2,100.9"/>
<polygon class="t" points="221.0,53.3 265.2,78.8 231.2,98.4 187.0,72.9"/></g>
<g class="b red">
<polygon class="l" points="197.2,62.7 231.2,82.3 231.2,92.5 197.2,72.9"/>
<polygon class="r" points="255.0,68.6 231.2,82.3 231.2,92.5 255.0,78.8"/>
<polygon class="t" points="221.0,49.0 255.0,68.6 231.2,82.3 197.2,62.7"/></g>
<g class="b teal">
<polygon class="l" points="110.5,83.4 124.1,91.2 124.1,96.0 110.5,88.1"/>
<polygon class="r" points="137.7,83.4 124.1,91.2 124.1,96.0 137.7,88.1"/>
<polygon class="t" points="124.1,75.5 137.7,83.4 124.1,91.2 110.5,83.4"/></g>
<g class="b yellow">
<polygon class="l" points="126.7,89.0 140.2,96.8 140.2,105.3 126.7,97.5"/>
<polygon class="r" points="153.8,89.0 140.2,96.8 140.2,105.3 153.8,97.5"/>
<polygon class="t" points="140.2,81.1 153.8,89.0 140.2,96.8 126.7,89.0"/></g>
<g class="b teal">
<polygon class="l" points="142.8,102.0 156.4,109.8 156.4,114.6 142.8,106.8"/>
<polygon class="r" points="170.0,102.0 156.4,109.8 156.4,114.6 170.0,106.8"/>
<polygon class="t" points="156.4,94.2 170.0,102.0 156.4,109.8 142.8,102.0"/></g>
<g class="b yellow">
<polygon class="l" points="94.4,89.0 108.0,96.8 108.0,105.3 94.4,97.5"/>
<polygon class="r" points="121.6,89.0 108.0,96.8 108.0,105.3 121.6,97.5"/>
<polygon class="t" points="108.0,81.1 121.6,89.0 108.0,96.8 94.4,89.0"/></g>
<g class="b teal">
<polygon class="l" points="110.5,102.0 124.1,109.8 124.1,114.6 110.5,106.8"/>
<polygon class="r" points="137.7,102.0 124.1,109.8 124.1,114.6 137.7,106.8"/>
<polygon class="t" points="124.1,94.2 137.7,102.0 124.1,109.8 110.5,102.0"/></g>
<g class="b yellow">
<polygon class="l" points="126.7,107.6 140.2,115.4 140.2,123.9 126.7,116.1"/>
<polygon class="r" points="153.8,107.6 140.2,115.4 140.2,123.9 153.8,116.1"/>
<polygon class="t" points="140.2,99.7 153.8,107.6 140.2,115.4 126.7,107.6"/></g>
<g class="b teal">
<polygon class="l" points="78.2,102.0 91.8,109.8 91.8,114.6 78.2,106.8"/>
<polygon class="r" points="105.4,102.0 91.8,109.8 91.8,114.6 105.4,106.8"/>
<polygon class="t" points="91.8,94.2 105.4,102.0 91.8,109.8 78.2,102.0"/></g>
<g class="b yellow">
<polygon class="l" points="94.4,107.6 108.0,115.4 108.0,123.9 94.4,116.1"/>
<polygon class="r" points="121.6,107.6 108.0,115.4 108.0,123.9 121.6,116.1"/>
<polygon class="t" points="108.0,99.7 121.6,107.6 108.0,115.4 94.4,107.6"/></g>
<g class="b teal">
<polygon class="l" points="110.5,120.6 124.1,128.5 124.1,133.2 110.5,125.4"/>
<polygon class="r" points="137.7,120.6 124.1,128.5 124.1,133.2 137.7,125.4"/>
<polygon class="t" points="124.1,112.8 137.7,120.6 124.1,128.5 110.5,120.6"/></g>
<g class="b blue">
<polygon class="l" points="144.5,139.0 170.0,153.7 170.0,155.8 144.5,141.1"/>
<polygon class="r" points="207.4,132.2 170.0,153.7 170.0,155.8 207.4,134.2"/>
<polygon class="t" points="181.9,117.5 207.4,132.2 170.0,153.7 144.5,139.0"/></g>
<g class="d-bean d-zeni"><use href="#td-zeni" width="33" height="44" x="156.9" y="54.0" class="d-zeniv"/></g>
<g class="d-bean d-pim"><use href="#td-pim" width="33" height="44" x="128.0" y="92.2" class="d-pimv"/></g></svg></div>`,

    mind: `<div class="td td-mind" role="img" aria-label="${t.demoMindLabel}"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="M0 50C50 50 40 14 100 14M0 50H100M0 50C50 50 40 86 100 86" vector-effect="non-scaling-stroke"/></svg><span class="d-hub">${t.demoMind0}</span><span class="d-pink">${t.demoMind1}</span><span class="d-yellow">${t.demoMind2}</span><span class="d-sug">${t.demoMind3}${person('zeni')}</span></div>`,
  };
}
