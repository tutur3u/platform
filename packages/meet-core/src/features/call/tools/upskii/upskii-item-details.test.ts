import type { UpskiiContentItem } from '@tuturuuu/internal-api/upskii-content';
import { describe, expect, it } from 'vitest';
import {
  groupUpskiiClasses,
  groupUpskiiItemsByModule,
  readUpskiiDetails,
  upskiiMonogram,
} from './upskii-item-details';
import { upskiiLessonPosition } from './upskii-lesson-follow';

const item = (
  id: string,
  title: string,
  extra: Record<string, unknown> = {}
): UpskiiContentItem =>
  ({
    id,
    title,
    kind: 'class',
    url: `https://app.upskii.com/classes/${id}`,
    updatedAt: null,
    classId: null,
    ...extra,
  }) as UpskiiContentItem;

describe('groupUpskiiClasses', () => {
  it('keeps the personal space apart from classes, in Upskii order', () => {
    const { classes, personal } = groupUpskiiClasses([
      item('a', 'AI-native teaching 101'),
      item('p', 'Không gian riêng'),
      item('b', 'Toán học lớp 9A'),
      item('q', 'Personal Space'),
    ]);
    expect(classes.map((entry) => entry.id)).toEqual(['a', 'b']);
    expect(personal.map((entry) => entry.id)).toEqual(['p', 'q']);
  });

  it('trusts an explicit personal flag over the title', () => {
    const { classes, personal } = groupUpskiiClasses([
      item('a', 'Personal', { personal: false }),
      item('b', 'My notes', { personal: true }),
    ]);
    expect(classes.map((entry) => entry.id)).toEqual(['a']);
    expect(personal.map((entry) => entry.id)).toEqual(['b']);
  });
});

describe('readUpskiiDetails', () => {
  it('drops images off the Upskii origin and malformed fields', () => {
    expect(
      readUpskiiDetails(
        item('a', 'A', {
          coverUrl: 'https://evil.example/cover.png',
          progress: 140,
          grade: '  9  ',
          status: 'archived',
          dueAt: 'not a date',
          module: { id: 'm1' },
        })
      )
    ).toMatchObject({
      imageUrl: null,
      progress: 100,
      grade: '9',
      status: null,
      dueAt: null,
      module: null,
    });
    expect(
      readUpskiiDetails(
        item('a', 'A', { coverUrl: 'https://app.upskii.com/c.png' })
      ).imageUrl
    ).toBe('https://app.upskii.com/c.png');
  });

  it('reads nothing from an item that carries only the base fields', () => {
    expect(readUpskiiDetails(item('a', 'A'))).toEqual({
      imageUrl: null,
      subject: null,
      grade: null,
      progress: null,
      personal: null,
      module: null,
      published: null,
      assessmentType: null,
      dueAt: null,
      status: null,
    });
  });
});

describe('groupUpskiiItemsByModule', () => {
  it('orders chapters by first appearance and closes with loose items', () => {
    const one = { id: 'm1', title: 'Chapter 1' };
    const two = { id: 'm2', title: 'Chapter 2' };
    const groups = groupUpskiiItemsByModule([
      item('l1', 'Intro', { module: one }),
      item('l9', 'Extra'),
      item('l3', 'Loops', { module: two }),
      item('l2', 'Values', { module: one }),
    ]);
    expect(
      groups.map((group) => [
        group.module?.title ?? null,
        group.items.map((entry) => entry.id),
      ])
    ).toEqual([
      ['Chapter 1', ['l1', 'l2']],
      ['Chapter 2', ['l3']],
      [null, ['l9']],
    ]);
  });

  it('returns one unnamed group when Upskii sends no chapters', () => {
    const groups = groupUpskiiItemsByModule([item('a', 'A'), item('b', 'B')]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.module).toBeNull();
  });
});

it('makes a monogram from the first two words', () => {
  expect(upskiiMonogram('Toán học lớp 9A')).toBe('TH');
  expect(upskiiMonogram('5A14')).toBe('5');
  expect(upskiiMonogram('   ')).toBe('·');
});

describe('upskiiLessonPosition', () => {
  it('follows the room until the attendee browses, and clamps', () => {
    expect(
      upskiiLessonPosition({
        follow: { kind: 'following' },
        presenterSection: 7,
        total: 3,
        drives: false,
      })
    ).toMatchObject({
      index: 2,
      presenter: 2,
      following: true,
      canNext: false,
    });
    expect(
      upskiiLessonPosition({
        follow: { kind: 'browsing', section: 0 },
        presenterSection: 2,
        total: 3,
        drives: false,
      })
    ).toMatchObject({ index: 0, presenter: 2, following: false });
  });

  it('never leaves the presenter browsing', () => {
    expect(
      upskiiLessonPosition({
        follow: { kind: 'browsing', section: 0 },
        presenterSection: 1,
        total: 3,
        drives: true,
      })
    ).toMatchObject({ index: 1, following: true, canPrevious: true });
  });
});
