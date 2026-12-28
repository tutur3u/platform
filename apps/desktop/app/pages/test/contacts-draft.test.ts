import { expect, test } from 'bun:test';
import { en, vi } from '../src/ui/app/texts/contacts';
import {
  calledOf,
  changes,
  type Contact,
  EMPTY,
  fieldsOf,
  initials,
  isBlank,
  isChanged,
  isSomebody,
} from '../src/ui/routes/contacts/draft';

const anna: Contact = {
  ...EMPTY,
  name: 'Anna Mẫu',
  phones: '0900 000 001\n0900 000 002',
  id: 'a',
  changed_at: 5,
  deleted_at: null,
};

test('only what is different is written', () => {
  const saved = fieldsOf(anna);
  expect(Object.keys(saved).sort()).toEqual([
    'address',
    'birthday',
    'company',
    'emails',
    'name',
    'note',
    'phones',
  ]);
  expect(isChanged(saved, { ...saved })).toBe(false);
  expect(
    changes(saved, { ...saved, note: 'Hello', birthday: '--05-04' })
  ).toEqual({ note: 'Hello', birthday: '--05-04' });
});

test('a contact needs something to be recognised by', () => {
  expect(isSomebody({ ...EMPTY, name: '  ', address: 'Example Street' })).toBe(
    false
  );
  expect(isSomebody({ ...EMPTY, emails: 'a@example.com' })).toBe(true);
  // Only an empty one may be left without a word.
  expect(isBlank(EMPTY)).toBe(true);
  expect(isBlank({ ...EMPTY, note: 'Hello' })).toBe(false);
  expect(isBlank({ ...EMPTY, birthday: '19' })).toBe(false);
});

test('what the heading and the round mark say', () => {
  expect(calledOf({ ...EMPTY, phones: '1\n2' })).toBe('1');
  expect(calledOf(EMPTY)).toBe('');
  expect(initials('nguyễn thị ánh')).toBe('NÁ');
  expect(initials('Anna')).toBe('A');
  expect(initials('anna@example.com')).toBe('');
  expect(initials('0900 000 001')).toBe('');
});

test('every text is there in both languages', () => {
  expect(Object.keys(vi).sort()).toEqual(Object.keys(en).sort());
  for (const [name, text] of Object.entries({ ...en, ...vi })) {
    expect(name.startsWith('contacts.')).toBe(true);
    expect(text.trim()).not.toBe('');
  }
});
