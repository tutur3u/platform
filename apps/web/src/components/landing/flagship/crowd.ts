// Visitors walk on their own layers above the hall, so moving them never repaints
// the floor plan. Positions count floor tiles: `a` runs right and down, `b` left and down.
type Visitor = readonly [
  hue: string,
  a: number,
  b: number,
  along: 'a' | 'b',
  tiles: number,
  seconds: number,
];

const visitors: readonly Visitor[] = [
  ['blue', 11.3, 2, 'b', 11, 19],
  ['orange', 10.8, 1, 'a', 9, 16],
  ['pink', 12.4, 9.4, 'b', -6.5, 13],
  ['green', 13.3, 3, 'b', 6, 12],
  ['red', 11.2, 7.4, 'a', 5, 11],
  ['teal', 14.4, 12.2, 'b', -8, 15],
  ['purple', 15.5, 5, 'b', 7, 14],
  ['pink', 16.5, 9.6, 'b', -5, 12],
  ['blue', 11.8, 12.9, 'a', 8, 15],
  // On the stage.
  ['green', 18.5, 6.4, 'b', 2.6, 7],
  ['yellow', 1, 15.9, 'a', 16, 27],
];

// The drawing is 68 by 44 tiles high and starts at -30, -4. A visitor is 1.5 by 3.2.
const size = { width: 1.5, height: 3.2 };
const percent = (value: number) => `${Number((value * 100).toFixed(2))}%`;

function visitor([hue, a, b, along, tiles, seconds]: Visitor, index: number) {
  const x = 1.732 * (a - b);
  const y = a + b;
  const [dx, dy] = along === 'a' ? [1.732, 1] : [-1.732, 1];
  return `<i class="${hue}" style="left:${percent((x - size.width / 2 + 30) / 68)};top:${percent((y - 2.83 + 4) / 44)};--x:${percent((dx * tiles) / size.width)};--y:${percent((dy * tiles) / size.height)};--pace:${seconds}s;--w:-${((index * 7) % 11) / 2}s"><svg viewBox="-.75 -2.83 1.5 3.2"><ellipse rx=".75" ry=".37" class="sh"/><rect x="-.52" y="-1.75" width="1.04" height="1.75" rx=".52"/><circle cy="-2.25" r=".58"/></svg></i>`;
}

export const crowd = `<span class="crowd" aria-hidden="true">${visitors.map(visitor).join('')}</span>`;
