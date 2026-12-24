import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { alike, between, outline } from '../src/ui/lib/chart-motion';
import { commonWay, nearest, passing, pushed, waysOf } from '../src/ui/lib/list-motion';
import { MOTION } from '../src/ui/lib/motion';
import { pageWay, sharedFrame } from '../src/ui/lib/page-motion';

const css = readFileSync(join(import.meta.dir, '../src/ui/motion.css'), 'utf8');

test('scripts and styles move with the same timing', () => {
  for (const [name, value] of Object.entries(MOTION)) {
    const written = new RegExp(`--motion-${name}: ([^;]+);`).exec(css)?.[1];
    expect(written, name).toBe(typeof value === 'number' ? `${value}ms` : value);
  }
});

test('the designs take their timing from there', () => {
  for (const file of ['classic.css', 'sorbet/sorbet.css']) {
    const design = readFileSync(join(import.meta.dir, '../src/ui', file), 'utf8');
    const own = [...design.matchAll(/--sorbet-duration-(?:fast|base|slow|sheet): ([^;]+);/g)].map(([, value]) => value!).filter((value) => value !== '0ms');
    expect(own.length, file).toBeGreaterThan(2);
    expect(own.filter((value) => !value.startsWith('var(--motion-')), file).toEqual([]);
  }
});

const at = (pathname: string, index = 0) => ({ pathname, state: { __TSR_index: index } });

test('a page comes in from the side it lies on', () => {
  expect(pageWay(at('/home', 1), at('/graph', 2))).toBe(1);
  expect(pageWay(at('/graph', 2), at('/home', 1))).toBe(-1);
  // The parts of Explorer keep their order, however somebody gets there.
  expect(pageWay(at('/explorer/activity', 1), at('/explorer/sources', 2))).toBe(-1);
  expect(pageWay(at('/explorer/sources', 3), at('/explorer/activity', 2))).toBe(1);
  expect(pageWay(at('/explorer/sources', 1), at('/explorer/sources/abc', 2))).toBe(1);
  expect(pageWay(at('/c/one', 1), at('/explorer', 2))).toBe(1);
});

test('only the parts of Explorer share their title and tabs', () => {
  expect(sharedFrame('/explorer', '/explorer/activity')).toBe(true);
  expect(sharedFrame('/c/one', '/explorer/sources/abc')).toBe(true);
  expect(sharedFrame('/home', '/explorer')).toBe(false);
  expect(sharedFrame('/graph', '/home')).toBe(false);
});

test('a row slides from close by, fades in from elsewhere, and stays still when nothing moved', () => {
  const at = (y: number) => ({ x: 0, y });
  const before = new Map([['a', at(0)], ['b', at(44)], ['c', at(88)], ['far', at(9000)]]);
  const now = new Map([['a', at(0)], ['c', at(44)], ['b', at(88)], ['far', at(132)], ['new', at(176)], ['below', at(4000)]]);
  const ways = waysOf(before, now, (key) => key !== 'below');
  expect([...ways]).toEqual([['c', at(44)], ['b', at(-44)], ['far', 'new'], ['new', 'new']]);
  // The page scrolled back by 30 as the list got shorter, so what closes the gap was seen 30 lower than the list says.
  expect([...waysOf(new Map([['a', at(0)], ['c', at(88)]]), new Map([['a', at(0)], ['c', at(44)]]), () => true, -30)]).toEqual([['c', at(14)]]);
});

test('a question that asks for a yes never moves, it only fades', () => {
  const rules = [...css.matchAll(/([^{}]*alert-dialog-content[^{}]*)\{([^}]*)\}/g)];
  expect(rules.map(([, , rule]) => /animation: ([\w-]+)/.exec(rule!)?.[1])).toEqual(['motion-come', 'motion-leave']);
  for (const name of ['motion-come', 'motion-leave']) expect(new RegExp(`@keyframes ${name} \\{([^@]*?)\\n\\}`).exec(css)?.[1], name).not.toMatch(/transform|translate|scale/);
  const grows = /const GROWS = (.+);/.exec(readFileSync(join(import.meta.dir, '../src/ui/lib/grow.ts'), 'utf8'))![1]!;
  expect(grows).toContain('dialog-content');
  expect(grows).not.toContain('alert-dialog-content');
});

test('a menu never moves, it only fades', () => {
  const rules = [...css.matchAll(/([^{}]*dropdown-menu-content[^{}]*)\{([^}]*)\}/g)];
  expect(rules.map(([, , rule]) => /animation: ([\w-]+)/.exec(rule!)?.[1])).toEqual(['motion-come', 'motion-leave']);
  for (const [, which] of rules) for (const part of ['dropdown-menu-sub-content', 'context-menu-content', 'context-menu-sub-content']) expect(which).toContain(part);
});

test('a scrolled list goes along with most of what is in view', () => {
  // A chat from below was pinned above: what is in view went down by one row, and the list goes with it.
  expect(commonWay([36, 36, 36, 0])).toBe(36);
  // One from the middle: half of the rows moved. The list stays.
  expect(commonWay([36, 36, 0, 0])).toBe(0);
  expect(commonWay([])).toBe(0);
});

test('one row goes past the others, not they past it', () => {
  const places = (...names: string[]) => new Map(names.map((name, index) => [name, { x: 0, y: index * 34 }]));
  const past = (from: string, to: string) => passing(places(...from), places(...to), to);
  expect(past('abcd', 'dabc')).toEqual(['d']);
  expect(past('abcd', 'bcda')).toEqual(['a']);
  // Two neighbours: the one that goes up.
  expect(past('abcd', 'acbd')).toEqual(['c']);
  expect(past('abcd', 'acd')).toEqual([]);
});

test('the keyboard goes on to the row that took the place of its own', () => {
  const places = new Map([['a', { x: 0, y: 20 }], ['b', { x: 0, y: 54 }], ['c', { x: 0, y: 88 }]]);
  expect(nearest(['a', 'b', 'c'], places, 54)).toBe('b');
  // The last one went, so it is the one above.
  expect(nearest(['a', 'b', 'c'], places, 122)).toBe('c');
  expect(nearest([], places, 54)).toBeUndefined();
});

test('an ordinary dialog that asks before something is deleted or sent stands still too', () => {
  const ui = join(import.meta.dir, '../src/ui/components');
  for (const [file, title] of [['chat-thread-actions', 'chat.deleteTitle'], ['retention-settings', 'retention.confirm'], ['project-settings', 'spaces.deleteTitle'],
    ['samples/sample-strip', 'spaces.deleteTitle'], ['links-made', 'improve.askTitle'], ['profile-fill', 'fill.ask.title'], ['../routes/calendar/editor', 'app.delete']] as const) {
    const before = readFileSync(join(ui, `${file}.tsx`), 'utf8').split(`'${title}'`)[0]!;
    expect(before.slice(before.lastIndexOf('<DialogContent')), file).toStartWith('<DialogContent data-asks=""');
  }
});

test('a line bends into one with as many points, and not into another', () => {
  expect(alike('M10,20L30,40.5L50,-1.2e-7', 'M12,8L31,0L50,9')).toBe(true);
  expect(alike('M10,20L30,40', 'M10,20L30,40L50,60')).toBe(false);
  // A gap where a value is missing begins a new line.
  expect(alike('M10,20L30,40L50,60', 'M10,20M30,40L50,60')).toBe(false);
  expect(alike('M 1,2 A 4,4,0,0,1,5,6 L 7,8 Z', 'M 1,9 A 4,4,0,0,1,5,3 L 7,2 Z')).toBe(true);
  expect(outline('M1,2A 4,4,0,0,1,\n        5,6Z')).toBe('M1,2A 4,4,0,0,1, 5,6Z');
  expect(between('M10,20L30,-40', 'M20,20L30,40', 0.5)).toBe('M15,20L30,0');
  expect(between('M10,20L30,-40', 'M20,20L30,40', 1)).toBe('M20,20L30,40');
});

test('what stands below a list comes from where it stood, whatever moved it', () => {
  const before = new Map([['below', 400], ['fixed', 20], ['far', 2000]]);
  const now = new Map([['below', 210], ['fixed', 20], ['far', 100], ['new', 300]]);
  expect([...pushed(before, now)]).toEqual([['below', 190]]);
  // Something above the scrolled page got 20 lower as well. The browser hides that, so nobody saw it.
  expect([...pushed(before, new Map([['below', 190]]), -20)]).toEqual([['below', 190]]);
});
