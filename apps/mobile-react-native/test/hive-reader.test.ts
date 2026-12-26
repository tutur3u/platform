import { readHiveBox } from '../src/flutter-upgrade/hive-reader';
import { crypto, file, key } from './fixtures/hive';

test('reads encrypted Hive 2 frames including updates and deletions', () => {
  const box = readHiveBox(file, key, crypto);
  expect(box.damagedAt).toBeNull();
  expect(box.entries).toEqual(
    new Map<string | number, unknown>([
      ['text', 'Xin chào, Tuturuuu'],
      ['number', 42],
      ['decimal', 1.5],
      ['yes', true],
      ['nothing', null],
      ['list', ['a', 1, false]],
      [
        'map',
        new Map<string, unknown>([
          ['title', 'Offline'],
          ['tags', ['x']],
        ]),
      ],
      [7, 'whole number key'],
      ['changed', 'second'],
    ])
  );
});

test('reports a wrong key instead of an empty box', () => {
  const box = readHiveBox(file, new Uint8Array(32), crypto);
  expect(box.entries.size).toBe(0);
  expect(box.damagedAt).toBe(0);
});

test('keeps what comes before a cut-off entry', () => {
  const box = readHiveBox(file.subarray(0, file.length - 3), key, crypto);
  expect(box.entries.get('text')).toBe('Xin chào, Tuturuuu');
  expect(box.damagedAt).toBeGreaterThan(0);
});

test('stops at a changed byte', () => {
  const changed = file.slice();
  changed[changed.length - 10] = (changed[changed.length - 10] as number) ^ 1;
  expect(readHiveBox(changed, key, crypto).damagedAt).toBeGreaterThan(0);
});

test('never writes to the file it reads', () => {
  const before = file.slice();
  readHiveBox(file, key, crypto);
  expect(file).toEqual(before);
});
