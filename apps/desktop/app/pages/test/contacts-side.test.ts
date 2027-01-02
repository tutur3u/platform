import { describe, expect, test } from 'bun:test';
import { sideListOf } from '../../src/main/side/check';
import { plainList } from '../src/ui/app/side';
import { en } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';
import {
  contactsInSide,
  type InSide,
} from '../src/ui/routes/contacts/side-list';

const ENGLISH: Record<string, string> = en;
const VIETNAMESE: Record<string, string> = vi;
const list = (more: Partial<InSide> = {}, words = ENGLISH) =>
  contactsInSide(
    { answers: '', clears: 0, ...more },
    (key) => words[key] ?? `no words: ${key}`
  );
/** What the main process keeps of it. Null: it refuses the list. */
const kept = (more?: Partial<InSide>, words?: Record<string, string>) =>
  sideListOf(plainList(list(more, words)), 'contacts');
const person = (id: string, name: string, line = '') => ({ id, name, line });
const many = (count: number) =>
  Array.from({ length: count }, (_, at) => person(`p${at}`, `Person ${at}`));

describe('the list of Contacts in the shared sidebar', () => {
  test('initials for a name, and a shape for a number', () => {
    const sent = list({
      rows: [person('b', 'Nguyễn Văn An', 'ACME'), person('a', '0901 234 567')],
      selected: 'a',
    });
    expect(sent.groups[0]!.rows).toEqual([
      {
        id: 'b',
        text: 'Nguyễn Văn An',
        line: 'ACME',
        initials: 'NA',
        icon: undefined,
      },
      {
        id: 'a',
        text: '0901 234 567',
        line: undefined,
        initials: undefined,
        icon: 'people',
      },
    ]);
    expect(sent.selected).toBe('a');
    expect(sideListOf(plainList(sent), 'contacts')).not.toBeNull();
  });

  test('nobody yet, nobody found, and not read, in both languages', () => {
    for (const words of [ENGLISH, VIETNAMESE]) {
      expect(list({ rows: [] }, words).message!.text).toBe(
        words['contacts.none']!
      );
      expect(list({ rows: [], answers: 'x' }, words).heard).toBe(
        words['contacts.noMatch']!
      );
      expect(kept({ rows: [] }, words)).not.toBeNull();
      expect(
        kept({ fault: words['contacts.why.full']! }, words)
      ).not.toBeNull();
      expect(kept({ rows: many(2_000) }, words)!.hint).toBe(
        words['contacts.most']!
      );
      expect(kept({ rows: many(50), answers: 'p' }, words)!.hint).toBe(
        words['contacts.mostFound']!
      );
    }
  });

  test('no row is chosen that was not given', () => {
    expect(list({ rows: many(2), selected: 'gone' }).selected).toBeUndefined();
  });
});
