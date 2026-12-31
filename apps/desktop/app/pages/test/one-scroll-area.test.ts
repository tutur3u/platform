import { afterAll, beforeAll, expect, test } from 'bun:test';
import { type Book, change, emptyBook, localDay } from '../../src/shared/habits';
import { openBrowser } from './real-browser';

let browser: Awaited<ReturnType<typeof openBrowser>>;
beforeAll(async () => {
  browser = await openBrowser();
}, 120_000);
afterAll(() => browser?.close());

/** Many rows, and each has hidden words for screen readers. */
function manyHabits(): Book {
  const now = new Date();
  const day = localDay(now);
  let book = emptyBook();
  for (let at = 0; at < 20; at++) {
    const habit = `habit-${at}`;
    book = change(
      book,
      { type: 'create', kind: 'check', name: `Habit ${at}`, goal: 1 },
      now,
      habit
    );
    book = change(book, { type: 'add', habit, day }, now, `entry-${at}`);
  }
  return book;
}

for (const height of [860, 420])
  test(`Habits scrolls in one area, in a window ${height} high`, async () => {
    const page = await browser.open('/habits', { width: 1200, height }, {
      'habits.read': { book: manyHabits(), revision: '1' },
    });
    try {
      await page.until(
        `document.querySelectorAll('main .sr-only').length >= 20`
      );
      const seen = await page.run(`(() => {
        const root = document.documentElement;
        const main = document.querySelector('main');
        const found = {
          isLong: main.scrollHeight > main.clientHeight,
          // Also counts what a locked window would not let anybody scroll to.
          outside: root.scrollHeight - innerHeight,
        };
        root.scrollTop = main.scrollTop = 1e6;
        const bottom = (one) => one.getBoundingClientRect().bottom;
        return {
          ...found,
          header: document.querySelector('[data-app-title]').getBoundingClientRect().top,
          empty: bottom(main) - bottom(main.querySelector('[data-page]')),
        };
      })()`);
      const why = 'The window scrolls as well as the page';
      expect(seen, why).toMatchObject({ isLong: true, outside: 0, header: 0 });
      expect(Math.abs(seen.empty), 'Empty space below').toBeLessThanOrEqual(1);
    } finally {
      await page.close();
    }
  }, 60_000);
