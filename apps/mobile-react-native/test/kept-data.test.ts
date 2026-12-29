import type { Directory } from 'expo-file-system';
import { hasKeptFlutterData } from '../src/flutter-upgrade/kept-data';

jest.mock('expo-file-system', () => {
  class File {
    name: string;
    size: number | null;
    constructor(name: string, size: number | null) {
      this.name = name;
      this.size = size;
    }
  }
  class Directory {
    name: string;
    entries: unknown[] | null;
    constructor(name: string, entries: unknown[] | null) {
      this.name = name;
      this.entries = entries;
    }
    get exists() {
      return this.entries !== null;
    }
    list() {
      if (!this.entries) throw new Error('synthetic');
      return this.entries;
    }
  }
  return { Directory, File, Paths: {} };
});

const { Directory: Folder, File } = jest.requireMock('expo-file-system');
const check = (...entries: unknown[]) =>
  hasKeptFlutterData(() => [new Folder('app_flutter', entries) as Directory]);

test('finds a stored box, also one folder down', () => {
  expect(check(new File('offline_queue.hive', 120))).toBe(true);
  expect(check(new Folder('boxes', [new File('habits.hive', 9)]))).toBe(true);
});

test('empty boxes, locks and other files are not kept data', () => {
  expect(
    check(
      new File('offline_queue.hive', 0),
      new File('offline_queue.lock', 10),
      new File('photo.png', 10)
    )
  ).toBe(false);
  expect(check()).toBe(false);
});

test('a phone that never had the earlier version shows no notice', () => {
  expect(
    hasKeptFlutterData(() => [new Folder('app_flutter', null) as Directory])
  ).toBe(false);
});

test('a folder that cannot be read counts as kept data', () => {
  expect(
    hasKeptFlutterData(() => {
      throw new Error('synthetic');
    })
  ).toBe(true);
});
