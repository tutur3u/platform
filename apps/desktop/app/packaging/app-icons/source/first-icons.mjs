import { blur, dice, mark, times } from './family.mjs';

const roll = dice(7);
const stars = times(
  46,
  () =>
    `<circle cx="${(110 + roll() * 804).toFixed(0)}" cy="${(110 + roll() * 760).toFixed(0)}" r="${(2 + roll() * 4).toFixed(1)}" fill="#fff" opacity="${(0.45 + roll() * 0.5).toFixed(2)}"/>`
);
const FIVE = [0, 72, 144, 216, 288];
const apricot = (x, y, size, turn) =>
  `<g transform="translate(${x} ${y}) rotate(${turn}) scale(${size})">${FIVE.map((a) => `<ellipse cx="0" cy="-30" rx="21" ry="27" fill="#ffd54a" transform="rotate(${a})"/>`).join('')}<circle r="13" fill="#e8622a"/>${FIVE.map((a) => `<circle cx="0" cy="-20" r="3.5" fill="#b93a14" transform="rotate(${a + 36})"/>`).join('')}</g>`;
const grid = times(14, (i) => {
  const at = 127 + i * 55;
  return `<path d="M${at} 100V924M100 ${at}H924" stroke="#fff" stroke-opacity=".13" stroke-width="2"/>`;
});
const BRAND = [
  ['#f05252', '#de3236'],
  ['#ff8a1e', '#f4720a'],
  ['#5bd450', '#41bf37'],
  ['#649fff', '#3f7ce6'],
];
export const same = (a, b) => [0, 1, 2, 3].map(() => [a, b]);
/** The colours of the logo itself, as `tuturuuu.svg` has them. */
export const LOGO = ['#e94646', '#fb7b05', '#4aca3f', '#4180e9'];
const TUBES = ['#ff4f7b', '#ffa13d', '#5dff8f', '#4fc3ff'];

/** The first twelve icons. People have saved their ids, so these never change. */
export const FIRST_ICONS = [
  {
    id: 'night-sky',
    en: 'Night sky',
    vi: 'Trời đêm',
    bg: ['#0c0b26', '#2a1c70', '#6a3cbf'],
    glows: [[512, 1010, 420, '#e0609e', 0.65]],
    colours: BRAND,
    under: stars,
  },
  {
    id: 'light',
    en: 'Light',
    vi: 'Sáng',
    bg: ['#ffffff', '#ffffff'],
    draw: () => mark((i) => `fill="${LOGO[i]}"`),
  },
  {
    id: 'dark',
    en: 'Dark',
    vi: 'Tối',
    bg: ['#34373f', '#202228', '#0f1013'],
    colours: BRAND,
  },
  {
    id: 'ink',
    en: 'Ink',
    vi: 'Mực',
    bg: ['#fbf6ea', '#f3ebd9', '#e8dcc3'],
    colours: same('#322c36', '#17141a'),
    soft: true,
  },
  {
    id: 'peach',
    en: 'Peach',
    vi: 'Đào',
    bg: ['#fff0e6', '#ffd3c7', '#ffaeb4'],
    soft: true,
    glows: [
      [260, 220, 380, '#fff3c4', 0.8],
      [860, 860, 380, '#ff8fb3', 0.65],
    ],
    colours: [
      ['#a3245f', '#7c1750'],
      ['#d93f52', '#c42f4c'],
      ['#ee5d33', '#dd4a2c'],
      ['#4d2350', '#331838'],
    ],
  },
  {
    id: 'matcha',
    en: 'Matcha',
    vi: 'Trà xanh',
    bg: ['#3f9a4c', '#1f7a46', '#0d4f3a'],
    glows: [
      [230, 190, 400, '#b4d83c', 0.55],
      [900, 860, 360, '#0fb39a', 0.45],
    ],
    colours: [
      ['#fff3a8', '#ffe06a'],
      ['#e2f8a6', '#c9ee76'],
      ['#ffffff', '#e9fbdc'],
      ['#ffffff', '#e6f9e2'],
    ],
  },
  {
    id: 'blueberry',
    en: 'Blueberry',
    vi: 'Việt quất',
    bg: ['#3f82ff', '#3a4fe6', '#2e1b9c'],
    glows: [
      [220, 210, 400, '#38c8ff', 0.6],
      [860, 880, 400, '#a03cf0', 0.6],
    ],
    colours: [
      ['#ffc9ec', '#ffa3dc'],
      ['#d9d2ff', '#bdb6ff'],
      ['#ffffff', '#dff0ff'],
      ['#ffffff', '#d9e8ff'],
    ],
  },
  {
    id: 'lavender',
    en: 'Lavender',
    vi: 'Oải hương',
    bg: ['#f7efff', '#e0ccff', '#c4a2ff'],
    soft: true,
    glows: [
      [840, 220, 380, '#ffc6ea', 0.8],
      [200, 860, 360, '#a9b8ff', 0.7],
    ],
    colours: [
      ['#c2338f', '#a32480'],
      ['#8e35d1', '#7526bb'],
      ['#6a3be0', '#5530c4'],
      ['#432089', '#30166b'],
    ],
  },
  {
    id: 'sunrise',
    en: 'Sunrise',
    vi: 'Bình minh',
    bg: ['#5b2a9d', '#d63a7a', '#ff9a3c'],
    glows: [[512, 960, 460, '#ffe36b', 0.75]],
    colours: same('#ffffff', '#fff0dc'),
    under:
      '<circle cx="512" cy="924" r="300" fill="#ffd65c" opacity=".5"/><circle cx="512" cy="924" r="210" fill="#ffe894" opacity=".55"/>',
  },
  {
    id: 'neon',
    en: 'Neon',
    vi: 'Đèn neon',
    bg: ['#1a1030', '#120b22', '#07050f'],
    glows: [
      [330, 330, 360, '#2447d8', 0.4],
      [780, 780, 360, '#d0227e', 0.4],
    ],
    defs: (id) => blur(id('halo'), 9),
    draw: (id) =>
      `<g filter="url(#${id('halo')})" opacity=".95">${mark((i) => `fill="${TUBES[i]}" fill-opacity=".35" stroke="${TUBES[i]}" stroke-width="10"`)}</g>${mark((i) => `fill="${TUBES[i]}" fill-opacity=".28" stroke="${TUBES[i]}" stroke-width="6"`)}`,
  },
  {
    id: 'blueprint',
    en: 'Blueprint',
    vi: 'Bản vẽ',
    bg: ['#2f6df0', '#1f55d4', '#143fab'],
    under: grid,
    draw: () =>
      mark(
        () => 'fill="#fff" fill-opacity=".42" stroke="#fff" stroke-width="6"'
      ),
  },
  {
    id: 'tet',
    en: 'Tết',
    vi: 'Tết',
    bg: ['#f0483a', '#d32030', '#96102a'],
    glows: [[250, 200, 360, '#ff9a4a', 0.5]],
    colours: same('#ffe9a0', '#ffc93a'),
    over:
      apricot(835, 205, 1.45, 10) +
      apricot(742, 158, 0.85, 40) +
      apricot(190, 850, 1.15, -15) +
      apricot(868, 322, 0.7, 0),
  },
];
