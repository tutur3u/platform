import type { Block } from './agenda.ts';
import { levelOf } from './counted.ts';
import { hourName } from './dates.ts';
import { h } from './dom.ts';

/**
 * Small drawings for Home. Each is made once and then only gets new values, so
 * the styles can move it from the old ones to the new ones. No timer and no
 * script moves anything. A drawing is hidden from screen readers, and whoever
 * uses one says the same in words.
 */
const SPACE = 'http://www.w3.org/2000/svg';
type Values = Record<string, string | number>;

function give(element: Element, values: Values): void {
  for (const [name, value] of Object.entries(values))
    element.setAttribute(name, String(value));
}
function shape(tag: string, values: Values, ...inside: Element[]): SVGElement {
  const element = document.createElementNS(SPACE, tag) as SVGElement;
  give(element, values);
  element.append(...inside);
  return element;
}
const drawing = (name: string, values: Values, ...inside: Element[]) =>
  shape(
    'svg',
    { 'aria-hidden': 'true', class: `chart ${name}`, ...values },
    ...inside
  );
/** What the mouse shows over a part. */
function hint(part: SVGElement, text: string): void {
  const title = shape('title', {});
  title.textContent = text;
  part.replaceChildren(title);
}
/** Without this, what is new on the page would appear with its last values. */
const settle = (root: Element) => void root.getBoundingClientRect();

export function ring() {
  const line = { cx: 60, cy: 60, r: 50, pathLength: 100 };
  const done = shape('circle', {
    ...line,
    class: 'chart-done',
    transform: 'rotate(-90 60 60)',
    'stroke-dasharray': '0 100',
    opacity: 0,
  });
  const root = drawing(
    'chart-ring',
    { viewBox: '0 0 120 120' },
    shape('circle', { ...line, class: 'chart-rest' }),
    done
  );
  return {
    root,
    set(share: number) {
      settle(root);
      give(done, {
        'stroke-dasharray': `${share * 100} 100`,
        opacity: share > 0 ? 1 : 0,
      });
    },
  };
}

const TALL = 72;
export type Bar = {
  name: string;
  /** Null: not known. */
  count: number | null;
  /** The same in whole words. */
  said: string;
};
/** One bar for each day, and below it the day and its number. */
export function bars(length: number, hue: 'green' | 'blue') {
  const all = Array.from({ length }, (_, at) =>
    shape('rect', {
      x: `${((at + 0.2) * 100) / length}%`,
      width: `${60 / length}%`,
      y: TALL,
      height: 4,
      rx: 4,
    })
  );
  const picture = drawing(`chart-bars chart-${hue}`, {}, ...all);
  const names = h('ol', { class: 'chart-names' });
  return {
    root: h('div', null, picture, names),
    set(days: readonly Bar[]) {
      const most = Math.max(1, ...days.map(({ count }) => count ?? 0));
      settle(picture);
      all.forEach((bar, at) => {
        const one = days[at];
        const count = one?.count ?? null;
        const tall = count ? Math.max(6, (count / most) * TALL) : 2;
        // It goes on below the edge, so that only its top is round.
        give(bar, { y: TALL - tall, height: tall + 4 });
        bar.setAttribute('class', count ? 'chart-bar' : 'chart-none');
        hint(bar, one?.said ?? '');
      });
      names.replaceChildren(
        ...days.map(({ name, count, said }) =>
          h(
            'li',
            null,
            h('span', { 'aria-hidden': 'true' }, name),
            h(
              'b',
              { 'aria-hidden': 'true' },
              count === null ? '–' : `${count}`
            ),
            h('span', { class: 'unseen' }, said)
          )
        )
      );
    },
  };
}

const CELL = 16;
/** A square for each day: a column for each week, the first week on the left. */
export function weeksMap(weeks: number) {
  const cells = Array.from({ length: weeks * 7 }, (_, at) =>
    shape('rect', {
      x: Math.floor(at / 7) * CELL + 1,
      y: (at % 7) * CELL + 1,
      width: CELL - 3,
      height: CELL - 3,
      rx: 4,
      'data-level': 'later',
    })
  );
  const root = drawing(
    'chart-weeks',
    { viewBox: `0 0 ${weeks * CELL} ${7 * CELL}` },
    ...cells
  );
  return {
    root,
    set(days: readonly Pick<Bar, 'count' | 'said'>[]) {
      const most = Math.max(0, ...days.map(({ count }) => count ?? 0));
      settle(root);
      cells.forEach((cell, at) => {
        const one = days[at];
        if (!one) {
          cell.setAttribute('data-level', 'later');
          cell.replaceChildren();
          return;
        }
        const { count, said } = one;
        cell.setAttribute(
          'data-level',
          count === null ? 'unknown' : String(levelOf(count, most))
        );
        hint(cell, said);
      });
    },
  };
}

const QUARTERS = 96;
/** Usually from 6 to 22, and longer if something lies outside of that. */
export function hoursOf(
  blocks: readonly Pick<Block<unknown>, 'from' | 'span'>[],
  minute: number
): { from: number; to: number } {
  const first = Math.min(24, ...blocks.map(({ from }) => from - 1));
  const last = Math.max(88, ...blocks.map(({ from, span }) => from - 1 + span));
  const now = minute / 15;
  return {
    from: Math.floor(Math.min(first, now) / 4) * 4,
    // The line for now needs some room on its right.
    to: Math.min(QUARTERS, Math.ceil(Math.max(last, now + 1) / 4) * 4),
  };
}

/** `until`: its real end, as a block is never shorter than half an hour. */
export type Stretch = Block<{ hue: string; said: string; until: number }>;
/** One day from left to right, with a line for now. */
export function dayLine() {
  const hours = shape('g', { class: 'chart-hours' });
  const events = shape('g', {});
  const now = shape('rect', {
    class: 'chart-now',
    width: 2,
    height: 52,
    y: 0,
    rx: 1,
  });
  const root = drawing('chart-day', {}, hours, events, now);
  let drawn = '';
  return {
    root,
    set(blocks: readonly Stretch[], time: Date) {
      const minute = time.getHours() * 60 + time.getMinutes();
      const { from, to } = hoursOf(blocks, minute);
      const place = (quarter: number) =>
        `${(((quarter - from) / (to - from)) * 100).toFixed(3)}%`;
      const wide = (span: number) =>
        `${((span / (to - from)) * 100).toFixed(3)}%`;
      // Every minute only the line moves. The events stay as they are.
      const key = JSON.stringify([blocks, from, to, hourName(13)]);
      if (key !== drawn) {
        drawn = key;
        const step = to - from > 64 ? 16 : 12;
        const marks: SVGElement[] = [];
        for (let at = Math.ceil(from / step) * step; at < to; at += step) {
          if (at === from) continue;
          const text = shape('text', { x: place(at), y: 68 });
          text.textContent = hourName(at / 4);
          marks.push(
            shape('line', { x1: place(at), x2: place(at), y1: 0, y2: 52 }),
            text
          );
        }
        hours.replaceChildren(...marks);
        const parts = blocks.map(({ event, from: begin, span, lane }) => {
          const [row = 1, of = 1] = lane.split('/').map(Number);
          const part = shape('rect', {
            class: `chart-event chart-${event.hue}`,
            x: place(begin - 1),
            y: ((row - 1) * 52) / of + 1,
            width: 0,
            height: 52 / of - 2,
            rx: Math.min(4, 26 / of),
          });
          hint(part, event.said);
          return part;
        });
        events.replaceChildren(...parts);
        settle(root);
        parts.forEach((part, at) => {
          part.setAttribute('width', wide(blocks[at]?.span ?? 0));
        });
      }
      [...events.children].forEach((part, at) => {
        const block = blocks[at];
        const isOver =
          block !== undefined && block.event.until <= time.getTime();
        part.toggleAttribute('data-over', isOver);
      });
      now.setAttribute('x', place(minute / 15));
    },
  };
}
