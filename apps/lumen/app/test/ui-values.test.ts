import { afterAll, describe, expect, test } from 'bun:test';
import { en } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';
import { markdownDates } from '../src/ui/components/markdown-dates';
import { choiceLabel, choiceTone, isChoice } from '../src/ui/lib/choices';
import { dateAge, dateText, dayOf, showDate } from '../src/ui/lib/dates';
import { preferenceKey } from '../src/ui/preferences';

const zone = process.env.TZ;
afterAll(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });

describe('dates', () => {
  // One zone west of UTC, one east of it, and the far ends.
  for (const [name, offset] of [['America/Los_Angeles', 480], ['Asia/Ho_Chi_Minh', -420], ['Pacific/Kiritimati', -840], ['Pacific/Pago_Pago', 660]] as const) {
    test(`a stored day stays the same day in ${name}`, () => {
      process.env.TZ = name;
      expect(new Date(2026, 11, 22).getTimezoneOffset()).toBe(offset);
      expect(showDate('2026-12-22', 'en')).toBe('22 Dec 2026');
      expect(showDate('2026-01-01', 'en', 'minutes')).toBe('1 Jan 2026');
      expect(showDate('2026-12-22', 'vi')).toContain('22');
      for (const hour of [0, 12, 23]) {
        const now = new Date(2026, 11, 22, hour, 30).getTime();
        expect(dateText('2026-12-22', 'en', { now })).toBe('22 Dec 2026 · today');
        expect(dateText('2026-12-22', 'vi', { now })).toEndWith(' · hôm nay');
        expect(dateText('2026-12-21', 'en', { now })).toBe('21 Dec 2026 · yesterday');
        expect(dateText('2026-12-02', 'en', { now })).toBe('2 Dec 2026 · 3 weeks ago');
      }
    });
  }

  test('a moment is shown in local time', () => {
    const at = Date.UTC(2026, 11, 22, 20, 5);
    process.env.TZ = 'America/Los_Angeles';
    expect(showDate(at, 'en', 'minutes')).toBe('22 Dec 2026, 12:05');
    process.env.TZ = 'Asia/Ho_Chi_Minh';
    expect(showDate(at, 'en', 'minutes')).toBe('23 Dec 2026, 03:05');
    expect(showDate('2026-12-22T20:05:00Z', 'en')).toBe('23 Dec 2026');
    expect(dateAge(at, 'en', 'minutes', at + 5 * 60_000)).toBe('5 minutes ago');
    expect(dateAge(at, 'en', 'minutes', at + 20_000)).toBe('now');
    expect(dateAge(at, 'en', 'minutes', at + 24 * 3_600_000)).toBe('yesterday');
    expect(dateAge(at, 'en', undefined, at + 5 * 60_000)).toBe('today');
  });

  test('turned off, only the exact date is left', () => {
    expect(dateText('2026-12-02', 'en', { relative: false })).toBe('2 Dec 2026');
  });

  test('text that is no real date stays as it was written', () => {
    for (const text of ['2026-02-31', 'next week', '2026-12', '']) {
      expect(dayOf(text)).toBeNull();
      expect(showDate(text, 'en')).toBe(text);
      expect(dateAge(text, 'en')).toBeNull();
    }
  });

  test('the choice to show relative times is one for all projects', () => {
    expect(preferenceKey('lumen.relativeTimes')).toBe('lumen.relativeTimes');
  });
});

describe('statuses and other choices', () => {
  const label = (messages: Record<string, string>) => (value: string) => choiceLabel(value, (choice) => messages[`choice.${choice}`]!);

  test('known ones have a name in each language, however they were stored', () => {
    expect(['active', 'Active', 'in_progress', 'In progress', 'in-progress'].map(label(en))).toEqual(['Active', 'Active', 'In progress', 'In progress', 'In progress']);
    expect(['active', 'todo'].map(label(vi))).toEqual(['Đang hoạt động', 'Cần làm']);
    expect(choiceTone('active')).toBe('success');
  });

  test("the person's own values only get a capital first letter", () => {
    expect(['warm lead', 'đang bàn', 'iOS', 'B2B', '3rd round', 'needs_reply', 'constructor'].map(label(en)))
      .toEqual(['Warm lead', 'Đang bàn', 'iOS', 'B2B', '3rd round', 'Needs reply', 'Constructor']);
    expect(choiceTone('warm lead')).toBeUndefined();
  });

  test('a text field called status counts, other text does not', () => {
    expect(isChoice({ key: 'status', type: 'text' })).toBe(true);
    expect(isChoice({ key: 'title', type: 'text' })).toBe(false);
  });
});

test('a list item that starts with a full date is marked, other text is left alone', () => {
  const text = (value: string) => ({ type: 'text', value });
  type Node = Parameters<ReturnType<typeof markdownDates>>[0];
  const item = (...children: Node[]): Node => ({ type: 'listItem', children: [{ type: 'paragraph', children }] });
  const tree: Node = {
    type: 'root', children: [
      { type: 'paragraph', children: [text('2026-12-02 in a sentence')] },
      { type: 'list', children: [
        item({ type: 'strong', children: [text('2026-12-02')] }, text(' — Signed')), item(text('2026-12-03: Paid')),
        item(text('2026-02-31 no such day')), item(text('2026-12-02-draft.md')), item(text('Due 2026-12-02')),
      ] },
    ],
  };
  markdownDates()(tree);
  const found = JSON.stringify(tree).match(/#lumen-day-[\d-]+/g);
  expect(found).toEqual(['#lumen-day-2026-12-02', '#lumen-day-2026-12-03']);
  expect(JSON.stringify(tree)).toContain('": Paid"');
});
