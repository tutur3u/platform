import { appearanceFile } from '../src/data/appearance-file';
import { AppearanceStore } from '../src/state/appearance-store';

const mockFiles = new Map<string, string>();
const mockFailing = { write: false, move: false };

jest.mock('expo-file-system', () => ({
  Paths: { document: 'documents' },
  File: class {
    readonly name: string;
    constructor(_folder: string, name: string) {
      this.name = name;
    }
    get exists() {
      return mockFiles.has(this.name);
    }
    textSync() {
      return mockFiles.get(this.name);
    }
    write(text: string) {
      // The phone can stop after a part of the text.
      mockFiles.set(this.name, mockFailing.write ? text.slice(0, 5) : text);
      if (mockFailing.write) throw new Error('synthetic');
    }
    moveSync(to: { name: string }, options?: { overwrite?: boolean }) {
      if (mockFiles.has(to.name) && !options?.overwrite) {
        throw new Error('It is there already');
      }
      mockFiles.delete(to.name);
      if (mockFailing.move) throw new Error('synthetic');
      mockFiles.set(to.name, this.textSync() ?? '');
      mockFiles.delete(this.name);
    }
  },
}));

const open = () => new AppearanceStore(appearanceFile);
const theme = () => open().getSnapshot().theme;

beforeEach(() => {
  mockFiles.clear();
  Object.assign(mockFailing, { write: false, move: false });
});

test('a choice replaces the one before and leaves one file', () => {
  expect(theme()).toBe('auto');
  expect(open().choose({ theme: 'dark' })).toBe(true);
  expect(open().choose({ theme: 'light' })).toBe(true);
  expect(theme()).toBe('light');
  expect(mockFiles.size).toBe(1);
});

test('a write that stops halfway keeps the earlier choice', () => {
  open().choose({ theme: 'dark' });
  mockFailing.write = true;
  expect(open().choose({ theme: 'light' })).toBe(false);
  expect(theme()).toBe('dark');

  mockFailing.write = false;
  expect(open().choose({ theme: 'light' })).toBe(true);
  expect(theme()).toBe('light');
});

test('a move that stops halfway loses no choice', () => {
  open().choose({ language: 'vi', theme: 'dark' });
  mockFailing.move = true;
  open().choose({ theme: 'light' });
  expect(open().getSnapshot()).toEqual({ language: 'vi', theme: 'light' });
});
