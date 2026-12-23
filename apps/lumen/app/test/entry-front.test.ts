import { expect, test } from 'bun:test';
import { withoutComments } from '../src/domain/plain-text';
import { FRONT, openPage } from '../src/ui/lib/entry/page';

const frontOf = (text: string) => FRONT.exec(text)?.[0];

test('the lines between two rules at the start of a note are found as they are written', () => {
  for (const front of ['---\ntitle: Oven\n---', '---\ntitle: Oven\ntags:\n  - bakery\n\t- offers\n\n# a remark\n- one\n---  ', '---\na-b:\n    deep: 1\n      deeper: 2\n   \n---']) {
    expect(frontOf(front)).toBe(front);
    expect(frontOf(`${front}\nThe note itself\n---\n`)).toBe(front);
  }
  for (const text of ['---\nJust words\n---\n', '---\n\ntitle: Oven\n---\n', 'title: Oven\n---\n', '---\ntitle: Oven\nJust words\n---\n', '---\ntitle: Oven\n  more\n', '---\ntitle: Oven\n----\n']) expect(frontOf(text)).toBeUndefined();
});

test('a note with many indented lines and no second rule opens at once', async () => {
  const note = (lines: number) => `---\nsteps:\n${'    turn the tray\n'.repeat(lines)}`;
  let started = performance.now();
  expect(frontOf(note(14))).toBeUndefined();
  expect(performance.now() - started).toBeLessThan(500);
  started = performance.now();
  expect(frontOf(note(4_000))).toBeUndefined();
  expect(frontOf(`---\n${'a-b: \t  c\n'.repeat(4_000)}`)).toBeUndefined();
  expect(performance.now() - started).toBeLessThan(500);
  await openPage(note(200));
  expect(performance.now() - started).toBeLessThan(5_000);
}, 20_000);

test('a hidden comment leaves a space, and one that is not closed stays as it is written', () => {
  expect(withoutComments('Tray <!-- old --> two<!----> <!-- a --><!-- b -->end')).toBe('Tray   two    end');
  expect(withoutComments('Open <!-- never closed')).toBe('Open <!-- never closed');
  expect(withoutComments('--> <!--> and -->')).toBe('-->  ');
  const started = performance.now();
  expect(withoutComments('<!--'.repeat(20_000))).toHaveLength(80_000);
  expect(performance.now() - started).toBeLessThan(500);
});
