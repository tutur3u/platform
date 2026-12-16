// One floor plan shared by the hero and the Worlds chapter.
export function hall(label?: string) {
  const content = label
    ? `<g id="edufest">
<defs>
  <g id="booth">
    <path fill="color-mix(in oklab,var(--k),var(--s) 26%)" d="M0 0l2.425 1.4v1.7L0 1.7Z"/>
    <path fill="color-mix(in oklab,var(--k),var(--s) 48%)" d="M3.984 .5l-1.559 .9v1.7l1.559-.9Z"/>
    <path fill="var(--k)" d="M0 0l1.559-.9L3.984 .5l-1.559 .9Z"/>
  </g>
  <g id="side-booth">
    <path fill="color-mix(in oklab,var(--k),var(--s) 26%)" d="M0 0l1.559 .9v1.7L0 1.7Z"/>
    <path fill="color-mix(in oklab,var(--k),var(--s) 48%)" d="M3.984-.5L1.559 .9v1.7l2.425-1.4Z"/>
    <path fill="var(--k)" d="M0 0l2.425-1.4 1.559 .9L1.559 .9Z"/>
  </g>
</defs>
<g class="floor"><polygon class="f2" points="-28.27,16.32 8.10,37.33 36.37,21.00 36.37,22.00 8.10,38.33 -28.27,17.32"/><polygon class="f1" points="0.00,0.00 36.37,21.00 8.10,37.33 -28.27,16.32"/><path class="grid" d="M1.73,1.00L-26.54,17.32M3.46,2.00L-24.81,18.32M5.20,3.00L-23.08,19.32M6.93,4.00L-21.35,20.32M8.66,5.00L-19.61,21.32M10.39,6.00L-17.88,22.32M12.12,7.00L-16.15,23.32M13.86,8.00L-14.42,24.32M15.59,9.00L-12.69,25.32M17.32,10.00L-10.95,26.32M19.05,11.00L-9.22,27.32M20.78,12.00L-7.49,28.32M22.52,13.00L-5.76,29.32M24.25,14.00L-4.03,30.32M25.98,15.00L-2.29,31.32M27.71,16.00L-0.56,32.33M29.44,17.00L1.17,33.33M31.18,18.00L2.90,34.33M32.91,19.00L4.63,35.33M34.64,20.00L6.37,36.33M-1.73,1.00L34.64,22.00M-3.46,2.00L32.91,23.00M-5.20,3.00L31.18,24.00M-6.93,4.00L29.44,25.00M-8.66,5.00L27.71,26.00M-10.39,6.00L25.98,27.00M-12.12,7.00L24.25,28.00M-13.86,8.00L22.52,29.00M-15.59,9.00L20.78,30.00M-17.32,10.00L19.05,31.00M-19.05,11.00L17.32,32.00M-20.78,12.00L15.59,33.00M-22.52,13.00L13.86,34.00M-24.25,14.00L12.12,35.00M-25.98,15.00L10.39,36.00"/></g>
<use class="pink" x="-1.73" y="2.00" href="#booth"/>
<use class="pink" x="-3.46" y="3.00" href="#booth"/>
<use class="pink" x="1.04" y="3.60" href="#booth"/>
<use class="pink" x="-0.69" y="4.60" href="#booth"/>
<use class="blue" x="-6.75" y="4.90" href="#booth"/>
<use class="pink" x="3.81" y="5.20" href="#booth"/>
<use class="blue" x="-8.49" y="5.90" href="#booth"/>
<use class="pink" x="2.08" y="6.20" href="#booth"/>
<use class="blue" x="-3.98" y="6.50" href="#booth"/>
<use class="pink" x="6.58" y="6.80" href="#booth"/>
<use class="blue" x="-5.72" y="7.50" href="#booth"/>
<use class="pink" x="4.85" y="7.80" href="#booth"/>
<use class="yellow" x="-11.78" y="7.80" href="#booth"/>
<use class="blue" x="-1.21" y="8.10" href="#booth"/>
<use class="pink" x="9.35" y="8.40" href="#booth"/>
<use class="yellow" x="-13.51" y="8.80" href="#booth"/>
<use class="blue" x="-2.94" y="9.10" href="#booth"/>
<use class="pink" x="7.62" y="9.40" href="#booth"/>
<use class="yellow" x="-9.01" y="9.40" href="#booth"/>
<use class="blue" x="1.56" y="9.70" href="#booth"/>
<use class="teal" x="10.61" y="10.62" href="#side-booth"/>
<use class="yellow" x="-10.74" y="10.40" href="#booth"/>
<use class="blue" x="-0.17" y="10.70" href="#booth"/>
<use class="purple" x="-16.80" y="10.70" href="#booth"/>
<use class="yellow" x="-6.24" y="11.00" href="#booth"/>
<use class="blue" x="4.33" y="11.30" href="#booth"/>
<use class="purple" x="-18.53" y="11.70" href="#booth"/>
<use class="yellow" x="-7.97" y="12.00" href="#booth"/>
<use class="blue" x="2.60" y="12.30" href="#booth"/>
<use class="purple" x="-14.03" y="12.30" href="#booth"/>
<use class="yellow" x="-3.46" y="12.60" href="#booth"/>
<use class="teal" x="5.59" y="13.53" href="#side-booth"/>
<use class="purple" x="-15.76" y="13.30" href="#booth"/>
<use class="yellow" x="-5.20" y="13.60" href="#booth"/>
<use class="orange" x="-21.82" y="13.60" href="#booth"/>
<use class="purple" x="-11.26" y="13.90" href="#booth"/>
<use class="yellow" x="-0.69" y="14.20" href="#booth"/>
<use class="orange" x="-23.56" y="14.60" href="#booth"/>
<use class="purple" x="-12.99" y="14.90" href="#booth"/>
<use class="yellow" x="-2.42" y="15.20" href="#booth"/>
<use class="orange" x="-19.05" y="15.20" href="#booth"/>
<use class="purple" x="-8.49" y="15.50" href="#booth"/>
<use class="teal" x="0.56" y="16.43" href="#side-booth"/>
<use class="orange" x="-20.78" y="16.20" href="#booth"/>
<use class="purple" x="-10.22" y="16.50" href="#booth"/>
<use class="orange" x="-16.28" y="16.80" href="#booth"/>
<use class="purple" x="-5.72" y="17.10" href="#booth"/>
<use class="orange" x="-18.01" y="17.80" href="#booth"/>
<use class="purple" x="-7.45" y="18.10" href="#booth"/>
<use class="orange" x="-13.51" y="18.40" href="#booth"/>
<use class="teal" x="-4.46" y="19.32" href="#side-booth"/>
<use class="orange" x="-15.24" y="19.40" href="#booth"/>
<use class="orange" x="-10.74" y="20.00" href="#booth"/>
<use class="orange" x="-12.47" y="21.00" href="#booth"/>
<use class="teal" x="-9.48" y="22.23" href="#side-booth"/>
<g class="b red"><polygon class="l" points="10.65,28.75 14.12,30.75 14.12,31.85 10.65,29.85"/><polygon class="r" points="27.11,23.25 14.12,30.75 14.12,31.85 27.11,24.35"/><polygon class="t" points="23.64,21.25 27.11,23.25 14.12,30.75 10.65,28.75"/></g>
<g class="p blue w0"><ellipse cx="12.99" cy="15.50" rx=".75" ry=".38" class="sh"/><rect x="12.47" y="13.75" width="1.04" height="1.75" rx=".52"/><circle cx="12.99" cy="13.25" r=".58"/></g>
<g class="p pink w1"><ellipse cx="9.53" cy="19.50" rx=".75" ry=".38" class="sh"/><rect x="9.01" y="17.75" width="1.04" height="1.75" rx=".52"/><circle cx="9.53" cy="17.25" r=".58"/></g>
<g class="p green w2"><ellipse cx="12.56" cy="19.75" rx=".75" ry=".38" class="sh"/><rect x="12.04" y="18.00" width="1.04" height="1.75" rx=".52"/><circle cx="12.56" cy="17.50" r=".58"/></g>
<g class="p teal w3"><ellipse cx="16.89" cy="20.25" rx=".75" ry=".38" class="sh"/><rect x="16.37" y="18.50" width="1.04" height="1.75" rx=".52"/><circle cx="16.89" cy="18.00" r=".58"/></g>
<g class="p purple w0"><ellipse cx="14.72" cy="22.50" rx=".75" ry=".38" class="sh"/><rect x="14.20" y="20.75" width="1.04" height="1.75" rx=".52"/><circle cx="14.72" cy="20.25" r=".58"/></g>
<g class="p yellow w1"><ellipse cx="1.73" cy="23.00" rx=".75" ry=".38" class="sh"/><rect x="1.21" y="21.25" width="1.04" height="1.75" rx=".52"/><circle cx="1.73" cy="20.75" r=".58"/></g>
<g class="p yellow w2"><ellipse cx="19.05" cy="23.00" rx=".75" ry=".38" class="sh"/><rect x="18.53" y="21.25" width="1.04" height="1.75" rx=".52"/><circle cx="19.05" cy="20.75" r=".58"/></g>
<g class="p orange w3"><ellipse cx="9.53" cy="23.50" rx=".75" ry=".38" class="sh"/><rect x="9.01" y="21.75" width="1.04" height="1.75" rx=".52"/><circle cx="9.53" cy="21.25" r=".58"/></g>
<g class="p pink w0"><ellipse cx="13.86" cy="24.50" rx=".75" ry=".38" class="sh"/><rect x="13.34" y="22.75" width="1.04" height="1.75" rx=".52"/><circle cx="13.86" cy="22.25" r=".58"/></g>
<g class="p green w1"><ellipse cx="-6.06" cy="25.50" rx=".75" ry=".38" class="sh"/><rect x="-6.58" y="23.75" width="1.04" height="1.75" rx=".52"/><circle cx="-6.06" cy="23.25" r=".58"/></g>
<g class="p red w2"><ellipse cx="1.73" cy="26.00" rx=".75" ry=".38" class="sh"/><rect x="1.21" y="24.25" width="1.04" height="1.75" rx=".52"/><circle cx="1.73" cy="23.75" r=".58"/></g>
<g class="p blue w3"><ellipse cx="11.26" cy="26.50" rx=".75" ry=".38" class="sh"/><rect x="10.74" y="24.75" width="1.04" height="1.75" rx=".52"/><circle cx="11.26" cy="24.25" r=".58"/></g></g>`
    : '<use href="#edufest"/>';
  return `<svg class="hall" viewBox="-30 -4 68 44" width="680" height="440"
    ${label ? `role="img" aria-label="${label}"` : 'aria-hidden="true"'}>${content}</svg>`;
}
