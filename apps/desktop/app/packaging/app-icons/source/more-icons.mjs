import { blur, dice, linear, mark, times } from './family.mjs';
import { same } from './first-icons.mjs';

const poly = (points, fill, opacity = 1) =>
  `<polygon points="${points}" fill="${fill}" opacity="${opacity}"/>`;
const url = (id, name) => `url(#${id(name)})`;

/** A cherry flower: five petals, each with the notch at its tip. */
const cherry = (x, y, size, turn, petal = '#ffd3e2', heart = '#ff9dbf') =>
  `<g transform="translate(${x} ${y}) rotate(${turn}) scale(${size})">${[
    0, 72, 144, 216, 288,
  ]
    .map(
      (a) =>
        `<path d="M0 0C-38-22-36-74-13-86L0-70L13-86C36-74 38-22 0 0Z" fill="${petal}" transform="rotate(${a})"/>`
    )
    .join('')}<circle r="17" fill="${heart}"/>${[36, 108, 180, 252, 324]
    .map(
      (a) =>
        `<path d="M0-12V-34" stroke="#e0457f" stroke-width="5" stroke-linecap="round" transform="rotate(${a})"/>`
    )
    .join('')}</g>`;
const fallen = (x, y, size, turn) =>
  `<path d="M0 0C-38-22-36-74-13-86L0-70L13-86C36-74 38-22 0 0Z" fill="#ffc6da" transform="translate(${x} ${y}) rotate(${turn}) scale(${size})"/>`;

const pines = (seed, ground, height, step, fill) => {
  const roll = dice(seed);
  let trees = '';
  for (let x = 90; x < 950; x += step) {
    const tall = height * (0.7 + roll() * 0.6);
    const wide = tall * 0.27;
    const top = ground - tall + (roll() - 0.5) * height * 0.12;
    trees += `M${x} ${top.toFixed(0)}L${(x + wide).toFixed(0)} ${ground}V930H${(x - wide).toFixed(0)}V${ground}Z`;
  }
  const floor = `<rect x="90" y="${ground - height * 0.42}" width="850" height="${940 - ground + height * 0.42}" fill="${fill}"/>`;
  return `<path d="${trees}" fill="${fill}"/>${floor}`;
};

const wave = (y, swing, length, shift, fill, opacity = 1) => {
  let line = `M${shift} ${y}`;
  for (let x = shift; x < 960; x += length)
    line += `q${length / 4} ${-swing} ${length / 2} 0t${length / 2} 0`;
  return `<path d="${line}V940H60Z" fill="${fill}" opacity="${opacity}"/>`;
};

const city = (seed, base, low, high, fill) => {
  const roll = dice(seed);
  let line = `M80 940V${base}`;
  for (let x = 80; x < 940;) {
    const wide = 38 + roll() * 46;
    line += `V${(base - low - roll() * (high - low)).toFixed(0)}h${wide.toFixed(0)}`;
    x += wide;
  }
  return `<path d="${line}V940Z" fill="${fill}"/>`;
};

const RAINBOW = [
  '#f5235f',
  '#ff6420',
  '#f59a00',
  '#4fae2c',
  '#00a392',
  '#1f82ff',
  '#6a48ff',
  '#c62fd6',
];
const mix = (a, b, share) =>
  `#${[1, 3, 5]
    .map((at) =>
      Math.round(
        parseInt(a.slice(at, at + 2), 16) * (1 - share) +
          parseInt(b.slice(at, at + 2), 16) * share
      )
        .toString(16)
        .padStart(2, '0')
    )
    .join('')}`;
/** Cut crystal: a net of triangles whose colours run through the spectrum. */
const facets = (() => {
  const roll = dice(23);
  const corners = Array.from({ length: 7 }, (_, row) =>
    Array.from({ length: 7 }, (_, column) => [
      60 + column * 151 + (roll() - 0.5) * 84,
      60 + row * 151 + (roll() - 0.5) * 84,
    ])
  );
  const facet = (...points) => {
    const [x, y] = [0, 1].map(
      (i) => points.reduce((sum, point) => sum + point[i], 0) / 3
    );
    const at =
      Math.min(0.999, Math.max(0, (x * 0.72 + y * 0.5 - 90) / 1080)) *
      (RAINBOW.length - 1);
    const base = mix(
      RAINBOW[Math.floor(at)],
      RAINBOW[Math.floor(at) + 1],
      at % 1
    );
    const light = roll();
    const fill =
      light > 0.5
        ? mix(base, '#ffffff', (light - 0.5) * 0.5)
        : mix(base, '#1a0a4a', (0.5 - light) * 0.38);
    return `<polygon points="${points.map((point) => point.map((n) => n.toFixed(0)).join(',')).join(' ')}" fill="${fill}" stroke="${fill}" stroke-width="1.5"/>`;
  };
  return times(6, (row) =>
    times(6, (column) => {
      const [a, b] = [corners[row][column], corners[row][column + 1]];
      const [c, d] = [corners[row + 1][column], corners[row + 1][column + 1]];
      return (row + column) % 2
        ? facet(a, b, c) + facet(b, d, c)
        : facet(a, b, d) + facet(a, d, c);
    })
  );
})();

/** Lines that a rake leaves in sand, each with its lit edge. */
const furrows = times(13, (i) => {
  const y = 40 + i * 82;
  const line = `M60 ${y}C260 ${y - 90} 380 ${y + 90} 560 ${y + 10}S820 ${y - 70} 980 ${y + 30}`;
  return `<path d="${line}" stroke="#b9782a" stroke-opacity=".5" stroke-width="13"/><path d="${line}" stroke="#fff3cf" stroke-opacity=".75" stroke-width="8" transform="translate(0 11)"/>`;
});

/** The later icons, in the order in which people see them. */
export const MORE_ICONS = [
  {
    id: 'obsidian',
    en: 'Obsidian',
    vi: 'Hắc diện thạch',
    bg: ['#26272b', '#141518', '#08090a'],
    under:
      poly('100,100 640,100 330,470 100,560', '#50535c', 0.75) +
      poly('640,100 924,100 924,350 700,420', '#1b1c20') +
      poly('640,100 700,420 330,470', '#33353b') +
      poly('100,560 330,470 420,924 100,924', '#1a1b1f') +
      poly('924,350 924,924 610,924 700,420', '#34363d', 0.85) +
      poly('330,470 700,420 610,924 420,924', '#0a0b0c') +
      '<path d="M100 560L330 470L640 100M330 470L700 420L924 350M700 420L640 100M700 420L610 924M330 470L420 924" fill="none" stroke="#8b8f99" stroke-opacity=".38" stroke-width="3"/>',
    defs: (id) =>
      linear(
        id('titanium'),
        [
          [0, '#ffffff'],
          [0.25, '#cbc7c0'],
          [0.45, '#f5f2ec'],
          [0.7, '#aaa6a0'],
          [1, '#ece8e1'],
        ],
        'gradientUnits="userSpaceOnUse" x1="224" y1="96" x2="544" y2="416"'
      ),
    draw: (id) =>
      `<g filter="${url(id, 'shadow')}">${mark(() => `fill="${url(id, 'titanium')}"`)}</g>`,
  },
  {
    id: 'liquid-glass',
    en: 'Liquid glass',
    vi: 'Kính lỏng',
    bg: ['#56c8f5', '#7f86f7', '#e98bd6'],
    defs: (id) =>
      blur(id('melt'), 62) +
      blur(id('soft'), 7) +
      linear(id('sheen'), [
        [0, '#fff', 0.8],
        [1, '#fff', 0],
      ]) +
      linear(
        id('glass'),
        [
          [0, '#fff', 0.96],
          [0.45, '#fff', 0.7],
          [1, '#fff', 0.92],
        ],
        'x1="0" y1="0" x2="1" y2="1"'
      ) +
      `<filter id="${id('float')}" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="0" dy="15" stdDeviation="13" flood-color="#1c1470" flood-opacity=".6"/></filter>`,
    under: (id) =>
      `<g filter="${url(id, 'melt')}"><circle cx="210" cy="250" r="230" fill="#12a9ea"/><circle cx="810" cy="240" r="230" fill="#5a4df5"/><circle cx="230" cy="840" r="220" fill="#f25bb0"/><circle cx="840" cy="830" r="230" fill="#ff8a4a"/><circle cx="520" cy="540" r="180" fill="#7468f2"/></g><path d="M100 100H924V250C720 200 470 400 100 330Z" fill="${url(id, 'sheen')}" opacity=".5"/><circle cx="850" cy="700" r="120" fill="#fff" opacity=".13"/><circle cx="190" cy="600" r="64" fill="#fff" opacity=".14"/>`,
    draw: (id) =>
      `<g filter="${url(id, 'float')}">${mark(() => `fill="${url(id, 'glass')}"`)}</g><g filter="${url(id, 'soft')}" transform="translate(0 5)" opacity=".5">${mark(() => 'fill="none" stroke="#6a5cf0" stroke-width="3"')}</g>${mark(() => 'fill="none" stroke="#fff" stroke-width="2.6"')}`,
  },
  {
    id: 'aurora',
    en: 'Aurora',
    vi: 'Cực quang',
    bg: ['#04121f', '#06283a', '#0a3b46'],
    colours: same('#ffffff', '#d8fff0'),
    defs: (id) =>
      blur(id('veil'), 15) +
      linear(id('ray'), [
        [0, '#8a3dff', 0],
        [0.3, '#8d47ff', 0.85],
        [0.62, '#1fe59a', 0.95],
        [0.86, '#12c98f', 0.75],
        [1, '#12c98f', 0],
      ]),
    under: (id) => {
      const roll = dice(61);
      const curtain = (left, low, swing, opacity) =>
        times(27, (i) => {
          const x = left + i * 36;
          const foot = low + Math.sin(i / 3.1 + left) * swing;
          const tall = 430 + roll() * 190;
          return `<rect x="${x}" y="${(foot - tall).toFixed(0)}" width="46" height="${tall.toFixed(0)}" fill="${url(id, 'ray')}" opacity="${(opacity * (0.55 + roll() * 0.45)).toFixed(2)}"/>`;
        });
      return `<g filter="${url(id, 'veil')}">${curtain(60, 560, 95, 0.75)}${curtain(40, 740, 70, 0.7)}</g><path d="M80 850L230 720L330 800L480 680L640 815L760 725L950 860V940H80Z" fill="#03111b"/>`;
    },
  },
  {
    id: 'sakura',
    en: 'Sakura',
    vi: 'Hoa anh đào',
    bg: ['#ff9dc0', '#f7709f', '#e24b86'],
    colours: same('#ffffff', '#fff1f6'),
    // Flowers lie behind the mark and are pinker than it, so that its shape stays clear.
    under:
      fallen(320, 330, 0.5, 60) +
      fallen(880, 590, 0.55, -30) +
      fallen(520, 890, 0.5, 100) +
      cherry(846, 190, 1.2, 12) +
      cherry(690, 152, 0.68, 40, '#ffb9d1') +
      cherry(872, 388, 0.7, -10, '#ffb9d1') +
      cherry(176, 850, 1.1, -18) +
      cherry(330, 868, 0.62, 25, '#ffb9d1'),
  },
  {
    id: 'cyberpunk',
    en: 'Cyberpunk',
    vi: 'Cyberpunk',
    bg: ['#3a0ca3', '#c4119b', '#ff2e88'],
    under: (id) =>
      `<circle cx="512" cy="600" r="290" fill="${url(id, 'moon')}"/>${city(11, 800, 40, 230, '#7a0f94')}${city(29, 850, 20, 150, '#2b0a5e')}`,
    defs: (id) =>
      linear(id('moon'), [
        [0, '#ff9ad0', 0.9],
        [1, '#ff2e88', 0],
      ]),
    draw: (id) =>
      `<g transform="translate(-13 7)">${mark(() => 'fill="#1b0540"')}</g><g transform="translate(9 -5)">${mark(() => 'fill="#fff04d"')}</g><g filter="${url(id, 'shadow')}">${mark(() => 'fill="#22f0ff"')}</g>`,
  },
  {
    id: 'solar',
    en: 'Solar',
    vi: 'Mặt trời',
    bg: ['#ffc21a', '#ffab0f', '#ff8a00'],
    colours: same('#5a1607', '#3a0c05'),
    soft: true,
    under:
      times(16, (i) =>
        poly('512,512 452,-160 572,-160', '#fff2a0', 0.42).replace(
          '/>',
          ` transform="rotate(${i * 22.5} 512 512)"/>`
        )
      ) +
      '<circle cx="512" cy="512" r="372" fill="#ffe14a"/><circle cx="512" cy="512" r="330" fill="#fff07a" opacity=".75"/>',
  },
  {
    id: 'forest',
    en: 'Forest',
    vi: 'Rừng',
    bg: ['#c3d9a8', '#7fae86', '#1d4a3c'],
    colours: same('#fffaf0', '#ffe3a6'),
    under:
      pines(5, 600, 400, 66, '#5a9076') +
      pines(17, 770, 420, 84, '#2c6a57') +
      pines(41, 920, 400, 104, '#0f3a31'),
  },
  {
    id: 'oceanic',
    en: 'Oceanic',
    vi: 'Đại dương',
    bg: ['#7ff0e4', '#1fc4cf', '#0a8fb8'],
    colours: same('#ffffff', '#e6fdff'),
    under:
      wave(330, 46, 410, -80, '#22b9cd', 0.75) +
      wave(480, 50, 460, -240, '#0f9dc0', 0.85) +
      wave(640, 46, 390, -40, '#0a78a8', 0.9) +
      wave(790, 42, 430, -200, '#075a8c'),
  },
  {
    id: 'swiss-mono',
    en: 'Swiss mono',
    vi: 'Đen trắng',
    bg: ['#ffffff', '#ffffff', '#ffffff'],
    // The innermost upright starts exactly at the middle, so no arm is cut lengthwise.
    under: '<rect x="512" y="90" width="430" height="850" fill="#0a0a0a"/>',
    defs: (id) =>
      `<clipPath id="${id('left')}"><rect width="512" height="1024"/></clipPath><clipPath id="${id('right')}"><rect x="512" width="512" height="1024"/></clipPath>`,
    draw: (id) =>
      `<g clip-path="${url(id, 'left')}">${mark(() => 'fill="#0a0a0a"')}</g><g clip-path="${url(id, 'right')}">${mark(() => 'fill="#fff"')}</g>`,
  },
  {
    id: 'retro-terminal',
    en: 'Retro terminal',
    vi: 'Terminal cổ điển',
    bg: ['#0b2a17', '#062012', '#020c07'],
    glows: [[512, 480, 520, '#1fae55', 0.5]],
    defs: (id) => blur(id('phosphor'), 13),
    draw: (id) =>
      `<g filter="${url(id, 'phosphor')}" opacity=".85">${mark(() => 'fill="#2bff77"')}</g>${mark(() => 'fill="#6dff9c"')}`,
    over: times(
      52,
      (i) =>
        `<rect x="90" y="${100 + i * 16}" width="850" height="6" fill="#00140a" opacity=".42"/>`
    ),
  },
  {
    id: 'rose-gold',
    en: 'Rose gold',
    vi: 'Vàng hồng',
    bg: ['#d8917f', '#b0614f', '#7d3b35'],
    colours: same('#ffffff', '#ffe9df'),
    defs: (id) =>
      linear(
        id('metal'),
        [
          [0, '#ffe0d4', 0.7],
          [0.18, '#d08975', 0],
          [0.34, '#ffcdbb', 0.5],
          [0.47, '#94503f', 0.35],
          [0.7, '#f3b5a0', 0.45],
          [0.86, '#7d3b35', 0.25],
          [1, '#ffc9b6', 0.6],
        ],
        'x1="0" y1=".1" x2="1" y2=".9"'
      ),
    under: (id) => {
      const roll = dice(3);
      return `<rect x="100" y="100" width="824" height="824" fill="${url(id, 'metal')}"/>${times(150, () => `<rect x="90" y="${(100 + roll() * 824).toFixed(0)}" width="850" height="${(1 + roll() * 2).toFixed(1)}" fill="${roll() > 0.5 ? '#fff' : '#6b2f28'}" opacity="${(0.05 + roll() * 0.09).toFixed(2)}"/>`)}`;
    },
  },
  {
    id: 'prism',
    en: 'Prism',
    vi: 'Lăng kính',
    bg: ['#ff6a2b', '#3ccf4e', '#7a45ff'],
    under: facets,
    colours: same('#ffffff', '#ffffff'),
  },
];

/** Raked sand with the mark stitched on it: the usual icon of the Sandbox Preview. */
export const SANDBOX_ICON = {
  id: 'sandbox',
  en: 'Sandbox',
  vi: 'Hộp cát',
  bg: ['#ffdf9a', '#f5c56c', '#dfa044'],
  under: `<g fill="none">${furrows}</g>`,
  colours: same('#0f8f8c', '#066a72'),
  over: '<g fill="none" stroke="#d9fff4" stroke-width="7" stroke-linecap="round" stroke-dasharray="20 22"><path d="M264 264H649M264 374V760M374 760H733Q760 760 760 733V264M374 650H623Q650 650 650 623V374M374 540H513Q540 540 540 513V374"/></g>',
};
