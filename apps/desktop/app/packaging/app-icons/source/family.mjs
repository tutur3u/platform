/**
 * What every app icon shares: the canvas, the tile, the mark and the signs of
 * the channels. An icon only describes its colours and what lies around the mark.
 */
export const CANVAS = 1024;
export const TILE = { from: 100, to: 924 };
/** Radius of Apple's continuous corner, as macOS draws the icon of a closed app. */
export const CORNER = 216;

// The corner of a continuous rounded rectangle, as multiples of its radius.
const curve = [
  [1.52866498, 0],
  [1.08849296, 0, 0.86840694, 0, 0.63149379, 0.07491139],
  [0.37282383, 0.16905956, 0.16905956, 0.37282383, 0.07491139, 0.63149379],
  [0, 0.86840694, 0, 1.08849296, 0, 1.52866498],
];

/** The outline of the tile. macOS adds the shadow and the light rim itself. */
export const TILE_PATH = (() => {
  const { from, to } = TILE;
  const pairs = (list) =>
    Array.from({ length: list.length / 2 }, (_, i) =>
      list.slice(i * 2, i * 2 + 2)
    );
  const backwards = [
    curve[3].slice(4),
    [...curve[3].slice(2, 4), ...curve[3].slice(0, 2), ...curve[2].slice(4)],
    [...curve[2].slice(2, 4), ...curve[2].slice(0, 2), ...curve[1].slice(4)],
    [...curve[1].slice(2, 4), ...curve[1].slice(0, 2), ...curve[0]],
  ];
  const corners = [
    [curve, (x, y) => [from + x, from + y]],
    [backwards, (x, y) => [from + x, to - y]],
    [curve, (x, y) => [to - x, to - y]],
    [backwards, (x, y) => [to - x, from + y]],
  ];
  const draw = ([steps, place]) =>
    steps.map((step, i) => {
      const points = pairs(step)
        .map(([x, y]) => place(x * CORNER, y * CORNER))
        .map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`);
      return `${i ? 'C' : 'L'}${points.join(' ')}`;
    });
  return `${corners.flatMap(draw).join('').replace('L', 'M')}Z`;
})();

/** The Tuturuuu mark: the red, orange and green angles, then the blue lines. */
export const MARK = [
  'M544 112C544 103.163 536.837 96 528 96C519.163 96 512 103.163 512 112V368C512 376.837 504.837 384 496 384H304C295.163 384 288 391.163 288 400C288 408.837 295.163 416 304 416H512H528C536.837 416 544 408.837 544 400V384V112Z',
  'M480 176C480 167.163 472.837 160 464 160C455.163 160 448 167.163 448 176V304C448 312.837 440.837 320 432 320H304C295.163 320 288 327.163 288 336C288 344.837 295.163 352 304 352H448H464C472.837 352 480 344.837 480 336V320V176Z',
  'M416 176C416 167.163 408.837 160 400 160C391.163 160 384 167.163 384 176V240C384 248.837 376.837 256 368 256H304C295.163 256 288 263.163 288 272C288 280.837 295.163 288 304 288H384H400C408.837 288 416 280.837 416 272V256V176Z',
  'M240 96C231.163 96 224 103.163 224 112C224 120.837 231.163 128 240 128H464C472.837 128 480 120.837 480 112C480 103.163 472.837 96 464 96H240ZM256 176C256 167.163 248.837 160 240 160C231.163 160 224 167.163 224 176V400C224 408.837 231.163 416 240 416C248.837 416 256 408.837 256 400V176Z',
];
const PLACE = 'translate(237 237) scale(1.71875) translate(-224 -96)';
/** The whole mark as one group. `paint` gives the attributes of each part. */
export const mark = (paint, group = '') =>
  `<g transform="${PLACE}" ${group}>${MARK.map((d, i) => `<path d="${d}" ${paint(i)}/>`).join('')}</g>`;

/** Repeatable "random" numbers, so that nothing moves between two exports. */
export const dice = (seed) => () =>
  (seed = (seed * 16807) % 2147483647) / 2147483647;
export const times = (count, make) =>
  Array.from({ length: count }, (_, i) => make(i)).join('');

export const linear = (id, stops, at = 'x1="0" y1="0" x2="0" y2="1"') =>
  `<linearGradient id="${id}" ${at}>${stops
    .map(
      ([offset, colour, opacity = 1]) =>
        `<stop offset="${offset}" stop-color="${colour}" stop-opacity="${opacity}"/>`
    )
    .join('')}</linearGradient>`;
export const blur = (id, by) =>
  `<filter id="${id}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${by}"/></filter>`;

// Both signs stay inside the tile: macOS shrinks an icon with anything outside.
const signed = (inner) =>
  `<g transform="translate(784 784) scale(.75) translate(-866 -866)">${inner}</g>`;
export const SIGNS = {
  nightly: signed(
    '<circle cx="866" cy="866" r="136" fill="#fff"/><circle cx="866" cy="866" r="118" fill="#241a5e"/><path d="M897 924a68 68 0 1 1-24-125 54 54 0 0 0 55 86 68 68 0 0 1-31 39z" fill="#ffdc73"/>'
  ),
  canary: signed(
    '<circle cx="866" cy="866" r="136" fill="#fff"/><circle cx="866" cy="866" r="118" fill="#ffd21f"/><path d="M782 822c10-34 38-52 68-48 30 4 46 28 48 54 4 18 22 30 52 34-6 44-38 72-82 72-46 0-76-30-76-72 0-8 1-14 3-20z" fill="#3d2c00"/><path d="M786 812l-34 20 38 12z" fill="#e8622a"/><circle cx="828" cy="816" r="11" fill="#fff"/>'
  ),
};

/**
 * Draws an icon as SVG. It may have:
 * - `bg`: three colours from the top to the bottom; `glows`: [x, y, r, colour, opacity]
 * - `colours`: two colours for each part of the mark, or `draw` for a mark of its own
 * - `defs`, `under` and `over`: SVG, or a function that gets the maker of unique ids
 * - `soft`: a lighter shadow under the mark, for light tiles
 */
export function drawIcon(icon, { sign, uid = icon.id, size = CANVAS } = {}) {
  const id = (name) => `${uid}-${name}`;
  const part = (value) =>
    typeof value === 'function' ? value(id) : (value ?? '');
  const { bg, glows = [], colours } = icon;
  const defs = [
    // A mask cuts the finished picture once. A clip would cut every layer and roughen the edge.
    `<mask id="${id('tile')}" maskUnits="userSpaceOnUse" x="0" y="0" width="${CANVAS}" height="${CANVAS}"><path d="${TILE_PATH}" fill="#fff"/></mask>`,
    linear(
      id('bg'),
      bg.map((colour, i) => [i / (bg.length - 1), colour]),
      'x1="0" y1="0" x2=".35" y2="1"'
    ),
    ...glows.map(
      ([, , , colour, opacity], i) =>
        `<radialGradient id="${id(`glow${i}`)}"><stop stop-color="${colour}" stop-opacity="${opacity}"/><stop offset="1" stop-color="${colour}" stop-opacity="0"/></radialGradient>`
    ),
    ...(colours ?? []).map(([a, b], i) =>
      linear(
        id(`part${i}`),
        [
          [0, a],
          [1, b],
        ],
        'x1="0" y1="0" x2="1" y2="1"'
      )
    ),
    `<filter id="${id('shadow')}" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="8" stdDeviation="9" flood-color="#000" flood-opacity="${icon.soft ? 0.16 : 0.3}"/></filter>`,
    part(icon.defs),
  ].join('');
  const drawn = icon.draw
    ? icon.draw(id)
    : `<g filter="url(#${id('shadow')})">${mark((i) => `fill="url(#${id(`part${i}`)})"`)}</g>`;
  const around = `x="${TILE.from - 1}" y="${TILE.from - 1}" width="${TILE.to - TILE.from + 2}" height="${TILE.to - TILE.from + 2}"`;
  const lights = glows.map(
    ([x, y, r], i) =>
      `<circle cx="${x}" cy="${y}" r="${r}" fill="url(#${id(`glow${i}`)})"/>`
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${CANVAS} ${CANVAS}"><defs>${defs}</defs><g mask="url(#${id('tile')})"><rect ${around} fill="url(#${id('bg')})"/>${lights.join('')}${part(icon.under)}${drawn}${part(icon.over)}${sign ? SIGNS[sign] : ''}</g></svg>`;
}
