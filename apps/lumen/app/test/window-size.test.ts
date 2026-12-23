import { expect, test } from 'bun:test';
import { fitWindow, parseWindowSize } from '../src/ui/lib/window-size';

const wide = { width: 1440, height: 900 };

test('the small window keeps its chosen size and place, and always fits the screen', () => {
  const chosen = parseWindowSize('{"docked":true,"width":1200,"height":2000}');
  // Docked, it leaves room for the page beside it; its height is the screen's.
  expect(fitWindow(chosen, wide)).toMatchObject({ docked: true, width: 800, height: undefined });
  expect(fitWindow({ ...chosen, docked: false }, wide)).toMatchObject({ docked: false, width: 1200, height: 868 });
  // Too narrow to dock: it floats, and docks again on a wider screen.
  expect(fitWindow(chosen, { width: 900, height: 700 })).toMatchObject({ docked: false, canDock: false, phone: false });
  expect(fitWindow(chosen, { width: 390, height: 844 }).phone).toBe(true);
  expect(fitWindow({ docked: false, width: 10, height: 10 }, wide)).toMatchObject({ width: 340, height: 320 });
});

test('a damaged stored size gives the usual window', () => {
  for (const stored of [null, '', 'null', '[]', '{"width":"wide","docked":"yes"}']) {
    expect(fitWindow(parseWindowSize(stored), wide)).toMatchObject({ docked: false, width: 400, height: undefined });
  }
});
