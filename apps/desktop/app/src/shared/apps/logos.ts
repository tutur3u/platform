/**
 * The logos of the apps, one family: white shapes and one bright one, on a tile
 * of blended colours.
 */

/** A filled shape, a bar with round ends, or a filled shape with round corners. */
type Shape = string | [bar: string, width: number, filled?: 'filled'];
type Logo = {
  /** The tile: it blends from the first colour to the second, with two glows. */
  tile: [from: string, to: string, glow: string, other: string];
  /** Which corners the two glows sit in. */
  glows: keyof typeof GLOWS;
  accent: keyof typeof ACCENTS;
  white: Shape[];
  bright: Shape[];
};

/** Centre and size of each glow, on a tile of 480. */
const GLOWS = {
  topRight: [
    [400, 70, 300],
    [70, 420, 300],
  ],
  right: [
    [430, 300, 290],
    [110, 60, 250],
  ],
  left: [
    [90, 330, 300],
    [400, 110, 280],
  ],
  bottomRight: [
    [330, 440, 300],
    [400, 40, 260],
  ],
} as const;

const ACCENTS = {
  coral: ['#ffc58a', '#ff6f8f'],
  cream: ['#fffbd2', '#ffcf7d'],
  mint: ['#dcffd6', '#58efd2'],
  peach: ['#fff0b8', '#ffa99a'],
  sun: ['#fff27a', '#ffb02e'],
} as const;

const LOGOS = {
  platform: {
    tile: ['#d3246f', '#ff5c86', '#ff7a48', '#c93ce0'],
    glows: 'topRight',
    accent: 'sun',
    white: [
      [
        'M121 191L213 119a44 44 0 0 1 54 0L359 191a44 44 0 0 1 17 35V336a40 40 0 0 1-40 40H144a40 40 0 0 1-40-40V226a44 44 0 0 1 17-35Z',
        48,
      ],
    ],
    bright: [['M184 268Q240 324 296 268', 44]],
  },
  habits: {
    tile: ['#087c78', '#16b48b', '#37bcca', '#087074'],
    glows: 'topRight',
    accent: 'sun',
    white: [
      ['M362 286A132 132 0 1 1 204 113', 43],
      ['M174 245L223 294L304 207', 40],
    ],
    bright: ['M258 163Q260 69 387 84Q379 190 258 163Z'],
  },
  vision: {
    tile: ['#c2347a', '#f0639b', '#ff9a5c', '#8a3fd0'],
    glows: 'left',
    accent: 'sun',
    white: [
      [
        'M148 104H332a44 44 0 0 1 44 44V332a44 44 0 0 1-44 44H148a44 44 0 0 1-44-44V148a44 44 0 0 1 44-44Z',
        40,
      ],
      ['M116 326L196 246L252 302L296 258L364 326', 36],
    ],
    bright: ['M296 150a32 32 0 1 0 0 64a32 32 0 1 0 0-64Z'],
  },
  tasks: {
    tile: ['#4a35d6', '#7a5cff', '#2f9bff', '#c04dff'],
    glows: 'topRight',
    accent: 'mint',
    white: [
      ['M288 148H376', 48],
      'M112 328a32 32 0 1 0 64 0a32 32 0 1 0 -64 0Z',
      ['M240 328H376', 48],
    ],
    bright: [['M96 148L136 188L208 108', 48]],
  },
  calendar: {
    tile: ['#dd2a4a', '#f8573e', '#f0358f', '#f57c28'],
    glows: 'right',
    accent: 'sun',
    white: [
      'M160 80a24 24 0 0 1 24 24v16H296V104a24 24 0 0 1 48 0v16a56 56 0 0 1 56 56V344a56 56 0 0 1-56 56H136a56 56 0 0 1-56-56V176a56 56 0 0 1 56-56V104a24 24 0 0 1 24-24ZM128 216V336a16 16 0 0 0 16 16H336a16 16 0 0 0 16-16V216Z',
    ],
    bright: [
      'M264 240H308A20 20 0 0 1 328 260V308A20 20 0 0 1 308 328H264A20 20 0 0 1 244 308V260A20 20 0 0 1 264 240Z',
    ],
  },
  lumen: {
    tile: ['#de5c04', '#ee7e10', '#ee8a12', '#c038a4'],
    glows: 'bottomRight',
    accent: 'cream',
    white: [
      ['M104 104V312a64 64 0 0 0 64 64H376', 48],
      ['M184 245V154', 48],
      ['M235 296H326', 48],
    ],
    bright: [['M249 231L362 118', 48]],
  },
  chat: {
    tile: ['#0f9449', '#28a848', '#089090', '#78b022'],
    glows: 'bottomRight',
    accent: 'cream',
    white: [
      'M250 321.8A128 128 0 0 1 200 332H96A24 24 0 0 1 72 308V204A128 128 0 1 1 323.1 239.0A86 86 0 0 0 250 321.8ZM126 200a18 18 0 1 0 36 0a18 18 0 1 0 -36 0ZM182 200a18 18 0 1 0 36 0a18 18 0 1 0 -36 0ZM238 200a18 18 0 1 0 36 0a18 18 0 1 0 -36 0Z',
    ],
    bright: [
      'M336 258A66 66 0 0 1 402 324V374A16 16 0 0 1 386 390H336A66 66 0 0 1 336 258Z',
    ],
  },
  meet: {
    tile: ['#07857f', '#12a68e', '#1f74dc', '#45bb52'],
    glows: 'topRight',
    accent: 'sun',
    white: [
      [
        'M156 136H240a56 56 0 0 1 56 56V288a56 56 0 0 1-56 56H156a56 56 0 0 1-56-56V192a56 56 0 0 1 56-56Z',
        48,
      ],
    ],
    bright: [['M388 168V312L356 280V200Z', 32, 'filled']],
  },
  mail: {
    tile: ['#1f5fe6', '#3a86ff', '#7a4dff', '#10aede'],
    glows: 'left',
    accent: 'sun',
    white: [
      [
        'M250 136H152a48 48 0 0 0-48 48V320a48 48 0 0 0 48 48H328a48 48 0 0 0 48-48V252',
        48,
      ],
      ['M116 180L212 256a44 44 0 0 0 56 0L296 233', 48],
    ],
    bright: ['M300 136a52 52 0 1 0 104 0a52 52 0 1 0 -104 0Z'],
  },
  drive: {
    tile: ['#0a7ccc', '#1c9ce4', '#3a58ee', '#14b0a4'],
    glows: 'right',
    accent: 'sun',
    white: [
      [
        'M104 152a40 40 0 0 1 40-40H196L240 160H336a40 40 0 0 1 40 40V328a40 40 0 0 1-40 40H144a40 40 0 0 1-40-40Z',
        48,
      ],
    ],
    bright: [['M184 288H296', 48]],
  },
  docs: {
    tile: ['#2a58ee', '#457eff', '#149ede', '#7a56f5'],
    glows: 'right',
    accent: 'cream',
    white: [
      [
        'M168 104H264L352 192V336a40 40 0 0 1-40 40H168a40 40 0 0 1-40-40V144a40 40 0 0 1 40-40Z',
        48,
      ],
    ],
    bright: [
      ['M208 232H240', 40],
      ['M208 304H272', 40],
    ],
  },
  contacts: {
    tile: ['#7438ea', '#9c56ff', '#3f66ff', '#ee48ac'],
    glows: 'topRight',
    accent: 'peach',
    white: [
      'M128 148a64 64 0 1 0 128 0a64 64 0 1 0 -128 0Z',
      'M72 360C72 292 122 248 192 248S312 292 312 360A32 32 0 0 1 280 392H104A32 32 0 0 1 72 360Z',
    ],
    bright: [
      'M294 184a46 46 0 1 0 92 0a46 46 0 1 0 -92 0Z',
      [
        'M334 262C376 266 398 304 398 368A24 24 0 0 1 374 392H350C350 336 340 294 318 266Z',
        12,
        'filled',
      ],
    ],
  },
  finance: {
    tile: ['#047670', '#109a80', '#2fab52', '#147abf'],
    glows: 'right',
    accent: 'sun',
    white: [
      [
        'M328 104H148a44 44 0 0 0 0 88H336a40 40 0 0 1 40 40V336a40 40 0 0 1-40 40H152a48 48 0 0 1-48-48V148',
        48,
      ],
    ],
    bright: ['M268 284a32 32 0 1 0 64 0a32 32 0 1 0 -64 0Z'],
  },
  forms: {
    tile: ['#662ccc', '#8a50f2', '#bd45dc', '#4666f2'],
    glows: 'right',
    accent: 'mint',
    white: [
      ['M104 108H272', 44],
      ['M132 184H348a36 36 0 0 1 0 72H132a36 36 0 0 1 0-72Z', 36],
    ],
    bright: [
      'M136 300H344A50 50 0 0 1 344 400H136A50 50 0 0 1 136 300ZM184 348L202 330L227 355L280 312L297 333L225 391Z',
    ],
  },
  whiteboards: {
    tile: ['#d92c88', '#ff5599', '#9a3af0', '#ff7f48'],
    glows: 'left',
    accent: 'sun',
    white: [
      ['M104 344C136 264 184 264 200 320S264 392 296 336S352 304 376 336', 48],
    ],
    bright: [['M356 104L248 212', 72]],
  },
  track: {
    tile: ['#ee600c', '#fb8420', '#ea3a5e', '#f5a01c'],
    glows: 'bottomRight',
    accent: 'cream',
    white: [
      ['M200 96H280', 48],
      ['M240 168a104 104 0 1 0 .01 0Z', 48],
    ],
    bright: [['M240 272L276 230', 40]],
  },
  sheets: {
    tile: ['#128a36', '#30a946', '#8fb81e', '#08948a'],
    glows: 'left',
    accent: 'sun',
    white: [
      [
        'M152 104H328a48 48 0 0 1 48 48V328a48 48 0 0 1-48 48H152a48 48 0 0 1-48-48V152a48 48 0 0 1 48-48ZM200 104V376M104 200H376',
        48,
      ],
    ],
    bright: [
      'M266 248H310A18 18 0 0 1 328 266V310A18 18 0 0 1 310 328H266A18 18 0 0 1 248 310V266A18 18 0 0 1 266 248Z',
    ],
  },
  slides: {
    tile: ['#e8402c', '#fa7038', '#f79422', '#cc2c8a'],
    glows: 'bottomRight',
    accent: 'cream',
    white: [
      [
        'M96 104H384M128 104V208a40 40 0 0 0 40 40H312a40 40 0 0 0 40-40V104',
        48,
      ],
    ],
    bright: [['M152 384L240 312L328 384', 48]],
  },
  inventory: {
    tile: ['#8a4628', '#b2643a', '#c44458', '#c08228'],
    glows: 'left',
    accent: 'cream',
    white: [['M240 96L368 168V312L240 384L112 312V168Z', 48]],
    bright: [['M240 248V312M240 248L184 216M240 248L296 216', 40]],
  },
  storefront: {
    tile: ['#d32676', '#fb5486', '#fb7048', '#9340e6'],
    glows: 'bottomRight',
    accent: 'cream',
    white: [['M128 296V344a32 32 0 0 0 32 32H320a32 32 0 0 0 32-32V296', 48]],
    bright: [
      'M136 88H344A24 24 0 0 1 366 102L396 176V184A52 52 0 0 1 292 184A52 52 0 0 1 188 184A52 52 0 0 1 84 184V176L114 102A24 24 0 0 1 136 88Z',
    ],
  },
  pay: {
    tile: ['#3636cc', '#5a5cf2', '#8c40ee', '#1b90e4'],
    glows: 'topRight',
    accent: 'sun',
    white: [
      'M64.7 200.0L59.7 164.4A40 40 0 0 1 93.8 119.2L315.6 88.0A40 40 0 0 1 360.8 122.0L365.8 157.7Z',
      'M70.9 243.6L371.9 201.3L376.3 233.0A82 82 0 0 0 280.2 339.4L127.7 360.8A40 40 0 0 1 82.5 326.8Z',
    ],
    bright: ['M299 312a60 60 0 1 0 120 0a60 60 0 1 0 -120 0Z'],
  },
  cms: {
    tile: ['#3b4a72', '#596f9e', '#6656bc', '#3a8d9e'],
    glows: 'left',
    accent: 'coral',
    white: [
      'M110 200H194A30 30 0 0 1 224 230V362A30 30 0 0 1 194 392H110A30 30 0 0 1 80 362V230A30 30 0 0 1 110 200Z',
      ['M280 224H376', 48],
      ['M280 296H376', 48],
      ['M280 368H376', 48],
    ],
    bright: [
      'M110 88H370A30 30 0 0 1 400 118V138A30 30 0 0 1 370 168H110A30 30 0 0 1 80 138V118A30 30 0 0 1 110 88Z',
    ],
  },
  learn: {
    tile: ['#23902c', '#4cad36', '#aab420', '#0a9872'],
    glows: 'bottomRight',
    accent: 'sun',
    white: [
      [
        'M240 160C208 128 160 120 104 120V328C160 328 208 336 240 368C272 336 320 328 376 328V120C320 120 272 128 240 160Z',
        48,
      ],
    ],
    bright: [['M240 220V304', 44]],
  },
  teach: {
    tile: ['#d22a3c', '#fa584c', '#fa8436', '#c23696'],
    glows: 'topRight',
    accent: 'cream',
    white: [
      [
        'M376 152A48 48 0 0 0 328 104H152A48 48 0 0 0 104 152V280A48 48 0 0 0 152 328H184',
        48,
      ],
      ['M180 184H224', 40],
      ['M180 248H200', 40],
    ],
    bright: [
      'M272 232a48 48 0 1 0 96 0a48 48 0 1 0 -96 0Z',
      'M228 372C228 324 268 300 320 300S412 324 412 372A24 24 0 0 1 388 396H252A24 24 0 0 1 228 372Z',
    ],
  },
  lms: {
    tile: ['#1c4cd6', '#3b76fc', '#563ade', '#1a9ad0'],
    glows: 'right',
    accent: 'sun',
    white: [
      ['M240 104L388 180L240 256L92 180Z', 32, 'filled'],
      ['M160 296V328C160 352 196 372 232 372S304 352 304 328V296', 48],
    ],
    bright: [['M384 264V352', 48]],
  },
  colab: {
    tile: ['#982cae', '#c848b2', '#f7636f', '#6444ee'],
    glows: 'left',
    accent: 'sun',
    white: [['M104 104L272 164L200 200L164 272Z', 40, 'filled']],
    bright: [['M264 264L376 304L328 328L304 376Z', 40, 'filled']],
  },
  mira: {
    tile: ['#ea3a7c', '#ff608a', '#fa8a46', '#9a46ee'],
    glows: 'bottomRight',
    accent: 'cream',
    white: [
      [
        'M104 368V200C104 156 146 144 172 176L240 260L308 176C334 144 376 156 376 200V368',
        52,
      ],
    ],
    bright: ['M195 118a45 45 0 1 0 90 0a45 45 0 1 0 -90 0Z'],
  },
  'ai-studio': {
    tile: ['#5628dc', '#8648fc', '#dc48cc', '#2b7ef2'],
    glows: 'topRight',
    accent: 'mint',
    white: [
      [
        'M240 152H152a48 48 0 0 0-48 48V328a48 48 0 0 0 48 48H312a48 48 0 0 0 48-48V256',
        48,
      ],
      ['M192 248V280M272 248V280', 40],
    ],
    bright: [['M344 96V184M300 140H388', 44]],
  },
  worlds: {
    tile: ['#0a68ca', '#268eec', '#6440e8', '#14ae98'],
    glows: 'topRight',
    accent: 'sun',
    white: [
      'M137.1 195.9A112 112 0 1 1 341.7 286.9A130 3 24 0 1 137.1 195.9Z',
      'M130.4 262.9A112 112 0 0 0 296.3 336.8A206 73 24 0 1 130.4 262.9Z',
      ['M387.9 319.4A176 40 24 0 1 82.1 183.2', 42],
    ],
    bright: ['M318 112a42 42 0 1 0 84 0a42 42 0 1 0 -84 0Z'],
  },
  git: {
    tile: ['#2b3654', '#45557c', '#834494', '#2a768c'],
    glows: 'right',
    accent: 'coral',
    white: [
      ['M152 128V352', 48],
      'M108 120a44 44 0 1 0 88 0a44 44 0 1 0 -88 0Z',
      'M108 360a44 44 0 1 0 88 0a44 44 0 1 0 -88 0Z',
      ['M336 252C336 288 312 304 272 304H152', 48],
    ],
    bright: ['M288 152a48 48 0 1 0 96 0a48 48 0 1 0 -96 0Z'],
  },
  tools: {
    tile: ['#c2560e', '#da7418', '#e03a62', '#d08c12'],
    glows: 'left',
    accent: 'cream',
    white: [
      ['M210.2 138.5A52 52 0 1 1 146.5 101.8', 52],
      ['M160 210V368', 52],
      ['M328 104V192', 40],
    ],
    bright: [['M328 288V348', 88]],
  },
  shortener: {
    tile: ['#0888b6', '#1ca4d2', '#1ab296', '#3a64e6'],
    glows: 'bottomRight',
    accent: 'sun',
    white: [
      ['M200 164H176a76 76 0 0 0 0 152H200', 48],
      ['M192 240H288', 48],
    ],
    bright: [['M280 164H304a76 76 0 0 1 0 152H280', 48]],
  },
  notes: {
    tile: ['#b46400', '#dc8a10', '#e0603c', '#b8960c'],
    glows: 'right',
    accent: 'cream',
    white: [
      [
        'M144 104H336a40 40 0 0 1 40 40V268L268 376H144a40 40 0 0 1-40-40V144a40 40 0 0 1 40-40Z',
        48,
      ],
      ['M268 368V308a40 40 0 0 1 40-40H368', 40],
    ],
    bright: [['M188 200H288', 44]],
  },
} satisfies Record<string, Logo>;

export type LogoApp = keyof typeof LOGOS;

export const hasLogo = (app: string): app is LogoApp =>
  Object.hasOwn(LOGOS, app);

const stop = (colour: string, at: number, opacity = 1) =>
  `<stop offset="${at}" stop-color="${colour}" stop-opacity="${opacity}"/>`;

const drawn = (shape: Shape, colour: string) => {
  if (typeof shape === 'string')
    return `<path fill="${colour}" fill-rule="evenodd" d="${shape}"/>`;
  const [path, width, filled] = shape;
  return `<path fill="${filled ? colour : 'none'}" stroke="${colour}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" d="${path}"/>`;
};

/**
 * The logo of an app, drawn inline: no file and no request. The colours are
 * found by names of its own, so several logos can share a page. For the same logo
 * twice on one page, `place` tells them apart: letters, digits and hyphens. The
 * name must stand beside it, because a screen reader skips the drawing.
 */
export function appLogo(app: LogoApp, place = ''): string {
  const { tile, glows, accent, white, bright }: Logo = LOGOS[app];
  const id = `logo-${app}${place && `-${place}`}`;
  const glow = (index: 0 | 1) => {
    const [x, y, size] = GLOWS[glows][index];
    const colour = tile[index + 2] as string;
    return `<radialGradient id="${id}-${index}" gradientUnits="userSpaceOnUse" cx="${x}" cy="${y}" r="${size}">${stop(colour, 0)}${stop(colour, 0.45, 0.72)}${stop(colour, 1, 0)}</radialGradient>`;
  };
  const fill = (name: string | number) =>
    `<rect width="480" height="480" rx="106" fill="url(#${id}-${name})"/>`;
  const [from, to] = ACCENTS[accent];
  return `<svg class="app-logo" viewBox="0 0 480 480" aria-hidden="true"><defs><linearGradient id="${id}-tile" x1=".1" y1="0" x2=".9" y2="1">${stop(tile[0], 0)}${stop(tile[1], 1)}</linearGradient>${glow(0)}${glow(1)}<linearGradient id="${id}-accent" gradientUnits="userSpaceOnUse" x1="80" y1="80" x2="400" y2="400">${stop(from, 0)}${stop(to, 1)}</linearGradient></defs>${fill('tile')}${fill(0)}${fill(1)}${white.map((shape) => drawn(shape, '#fff')).join('')}${bright.map((shape) => drawn(shape, `url(#${id}-accent)`)).join('')}</svg>`;
}

/** The same shapes without the tile, in the colour of the text around them. */
export function appSymbol(app: LogoApp): string {
  const { white, bright }: Logo = LOGOS[app];
  return `<svg viewBox="64 64 352 352" aria-hidden="true">${[...white, ...bright].map((shape) => drawn(shape, 'currentColor')).join('')}</svg>`;
}
