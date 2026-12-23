import { describe, expect, test } from 'bun:test';
import { en } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';
import type { Draft } from '../src/profile/types';
import { answerTo, type Edits, together } from '../src/ui/routes/profile/answers';
import { settle, shown, type, type Typed, unsaved, updated, without } from '../src/ui/routes/profile/typed';

const data = { name: 'Robin', goals: 'Old', people: null };

test('only fields that differ are saved, so saving one never brings an old text back into another', () => {
  const typed = Object.entries({ name: 'Robin', goals: 'Old and new', people: '' }).reduce<Typed>((all, [key, text]) => type(all, data, key, text), {});
  expect(unsaved(typed, data)).toEqual({ goals: 'Old and new' });
  // Spaces at the end are not kept, so they are not a change that waits forever.
  expect(unsaved(type({}, data, 'goals', 'Old \n'), data)).toEqual({});
  expect(unsaved(type({}, data, 'goals', ''), data)).toEqual({ goals: '' });
});

test('an accepted draft shows at once, because what was typed there is let go', () => {
  const typed = type(type({}, data, 'goals', 'Older'), data, 'people', 'Ana');
  const accepted = { ...data, goals: 'Accepted' };
  expect(unsaved(typed, accepted)).toHaveProperty('goals');
  const rest = without(typed, ['goals']);
  expect(unsaved(rest, accepted)).toEqual({ people: 'Ana' });
  expect([shown(rest, accepted, 'goals'), shown(rest, accepted, 'people'), shown(rest, accepted, 'role')]).toEqual(['Accepted', 'Ana', '']);
});

test('what was saved from this window is not written back over what another window saved later', () => {
  const typed = type({}, data, 'goals', 'Typed here ');
  const done = settle(typed, unsaved(typed, data));
  const here = updated(data, data, { goals: 'Typed here ' });
  // The space at the end stays while typing goes on.
  expect([shown(done, here, 'goals'), unsaved(done, here)]).toEqual(['Typed here ', {}]);
  const there = { ...here, goals: 'Accepted in the other window' };
  expect([shown(done, there, 'goals'), unsaved(done, there)]).toEqual(['Accepted in the other window', {}]);
  // Typing again starts from the newer text, also when it is the same as before.
  expect(unsaved(type(done, there, 'goals', 'Typed here'), there)).toEqual({ goals: 'Typed here' });
  // What was typed while the first text was being saved still waits.
  expect(unsaved(settle(type(typed, data, 'goals', 'Typed here, more'), { goals: 'Typed here ' }), here)).toEqual({ goals: 'Typed here, more' });
  // An answer that arrives late does not hide a newer text that was read in the meantime.
  expect(updated(there, data, { goals: 'Typed here ' }).goals).toBe('Accepted in the other window');
});

describe('accepting drafts', () => {
  const draft = (field: Draft['field'], text: string, more: Partial<Draft> = {}): Draft => ({ field, text, before: '', sources: [], at: 1, ...more });

  test('all at once saves what the person made of each one, not the text it began as', () => {
    const drafts = [draft('goals', 'Model text'), draft('about', 'Second'), draft('focus', 'Third')];
    const edits: Edits = { goals: { at: 1, text: 'My words', before: '' }, about: { at: 0, text: 'For a draft that is gone', before: '' }, focus: { at: 1, text: '  ', before: '' } };
    expect(together(drafts, edits, () => '')).toEqual([{ field: 'goals', text: 'My words', before: '', at: 1 }, { field: 'about', text: 'Second', before: '', at: 1 }]);
    expect(answerTo(drafts[0]!, edits, '').item.text).toBe('My words');
  });

  test('one made without all of the text is added below it and waits for its own answer', () => {
    const older = draft('people', 'Ana, sister\n[[Trần Bảo]]', { before: 'Ana, sister' });
    const now = 'Ana, sister\nMinh, my new teacher';
    expect(answerTo(older, {}, now)).toMatchObject({ add: true, item: { text: `${now}\n[[Trần Bảo]]`, before: now } });
    const part = draft('about', 'Draws lamps.', { before: 'Long text', part: true });
    expect(answerTo(part, {}, 'Long text').item.text).toBe('Long text\nDraws lamps.');
    const current = { people: now, about: 'Long text', role: 'Editor' } as Record<string, string>;
    const role = draft('role', 'Lead designer', { before: 'Designer' });
    expect(together([older, part, role], {}, (field) => current[field] ?? '')).toEqual([]);
    expect(answerTo(draft('about', 'Draws lamps.', { part: true }), {}, '').add).toBe(false);
  });
});

test('every text for this page has the same blanks in both languages', () => {
  const blanks = (text: string) => [...text.matchAll(/\{\w+\}/g)].map(String).sort();
  for (const key of Object.keys(en).filter((item) => /^(fill|connected)\./.test(item)) as (keyof typeof en)[]) expect([key, blanks(vi[key])]).toEqual([key, blanks(en[key])]);
});
