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
 * found by names of its own, so several logos can share a page. Its name must
 * stand beside it, because a screen reader skips the drawing.
 */
export function appLogo(app: LogoApp): string {
  const { tile, glows, accent, white, bright }: Logo = LOGOS[app];
  const id = `logo-${app}`;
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
