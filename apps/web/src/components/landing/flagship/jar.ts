/** Every ball stands for this many AI credits, so the jars compare to scale. */
export const CREDITS_PER_BALL = 5_000;

const ball = 7.2;
const half = 40;
const shoulder = 85;
const reach = half - ball / 2;

const mixes = ['pink', 'blue', 'yellow', 'green'] as const;

// Rows from the floor up, packed like real balls. A dashed line with round caps
// draws every other ball of a row, so two short paths make a row of two colours.
function balls(total: number) {
  const rows: string[] = [];
  let left = total;
  for (let i = 0; left > 0; i++) {
    const y = shoulder + reach - i * ball * 0.866;
    const deep = Math.max(0, y - shoulder);
    const wide = 2 * Math.sqrt(Math.max(0, reach ** 2 - deep ** 2));
    const fits = Math.floor(wide / ball + 0.01) + 1;
    // Neighbouring rows sit in each other's gaps.
    const count = Math.min(left, fits % 2 === i % 2 ? fits - 1 || 1 : fits);
    const x = 56 - ((count - 1) / 2) * ball;
    left -= count;
    const dots = (from: number, hue: number) =>
      count > from
        ? `<path class="b-${mixes[hue % 4]}" d="M${(x + from * ball).toFixed(1)} ${y.toFixed(1)}h${((count - 1 - from) * ball + 0.1).toFixed(1)}"/>`
        : '';
    rows.push(
      `<g style="--i:${i}">${dots(0, i)}${dots(1, i + 1 + (i % 2))}</g>`
    );
  }
  return rows.join('');
}

const glass = '<path class="glass" d="M9 9V85a47 47 0 0 0 94 0V9M103 85V134"/>';

/** A u that holds one ball for every five thousand credits. */
export function creditJar(credits: number) {
  return `<svg class="jar" viewBox="0 0 112 143" aria-hidden="true">${glass}<g class="balls">${balls(Math.round(credits / CREDITS_PER_BALL))}</g></svg>`;
}

/** Usage arrives ball by ball and leaves again. It stands for no amount. */
export const usageJar = `<svg class="jar flow" viewBox="0 0 112 143" aria-hidden="true">${glass}<g class="balls">${mixes
  .map(
    (mix, i) =>
      `<path class="b-${mix}" style="--i:${i}" d="M${[50, 64, 45, 58][i]} ${[115, 112, 101, 99][i]}h0"/>`
  )
  .join('')}</g></svg>`;

const slab = (y: number, hue: string, i: number) =>
  `<g class="slab ${hue}" style="--i:${i}"><path class="l" d="M22 ${y}l34 19v13l-34-19z"/><path class="r" d="M90 ${y}l-34 19v13l34-19z"/><path class="t" d="M56 ${y - 19}l34 19-34 19-34-19z"/><path class="led" d="m64 ${y + 21} 12-6.7"/></g>`;

/** Apps dropped into the same u. */
export const tray = (apps: string) =>
  `<div class="jar tray" aria-hidden="true"><svg viewBox="0 0 112 143">${glass}</svg><div>${apps}</div></div>`;

/** A small stack of servers of your own. */
export const serverJar = `<svg class="jar own" viewBox="0 0 112 143" aria-hidden="true">${glass}${slab(84, 'purple', 0)}${slab(64, 'blue', 1)}${slab(44, 'pink', 2)}</svg>`;
