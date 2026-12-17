// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import en from '../../../../../../apps/meet/messages/en.json';
import { ReactionPicker } from './call-reactions';
import { peekGap } from './use-scroll-row';

const call = en.meet.call;

afterEach(() => {
  cleanup();
  localStorage.clear();
});

function show() {
  localStorage.setItem(
    'meet:recent-reaction-emoji',
    JSON.stringify(['\u{1F984}'])
  );
  render(
    <NextIntlClientProvider locale="en" messages={en}>
      <ReactionPicker react={vi.fn()} reactEmoji={vi.fn()} />
    </NextIntlClientProvider>
  );
  const group = screen.getByRole('group', { name: call.reactions });
  const row = group.querySelector<HTMLElement>(
    '[data-slot="call-reaction-row"]'
  );
  if (!row) throw new Error('no reaction row');
  return { group, row };
}

it('scrolls the reactions on one row and keeps More emoji beside it', () => {
  const { group, row } = show();
  // Only a mouse on a wide screen, which cannot swipe, gets a second line.
  expect(group.className.match(/\S*flex-wrap/g)).toEqual([
    'md:pointer-fine:flex-wrap',
  ]);
  expect(row.className).not.toContain('flex-wrap');
  expect(row.className).toContain('overflow-x-auto');
  // Six built-in reactions and one recent emoji scroll; "+" does not.
  expect(within(row).getAllByRole('button')).toHaveLength(7);
  const more = screen.getByRole('button', { name: call.reaction_more });
  expect(group.contains(more)).toBe(true);
  expect(row.contains(more)).toBe(false);
  for (const button of within(group).getAllByRole('button'))
    expect(button.className).toContain('pointer-coarse:size-11');
});

it('marks only the side that has more to scroll to', () => {
  const { row } = show();
  Object.defineProperties(row, {
    clientWidth: { configurable: true, value: 200 },
    scrollWidth: { configurable: true, value: 320 },
  });
  const scrollTo = (left: number) =>
    act(() => {
      row.scrollLeft = left;
      row.dispatchEvent(new Event('scroll'));
    });
  const sides = () => [
    row.hasAttribute('data-more-before'),
    row.hasAttribute('data-more-after'),
  ];
  scrollTo(0);
  expect(sides()).toEqual([false, true]);
  scrollTo(60);
  expect(sides()).toEqual([true, true]);
  scrollTo(120);
  expect(sides()).toEqual([true, false]);
});

it('cuts one button in half only when the row does not fit', () => {
  // Nine 44px buttons in 300px: the gap leaves a whole number and a half.
  const gap = peekGap(300, 44, 9) ?? 0;
  const pitch = 44 + gap;
  expect(gap).toBeGreaterThanOrEqual(4);
  expect((300 - 22) / pitch).toBeCloseTo(Math.round((300 - 22) / pitch));
  expect(peekGap(300, 44, 6)).toBeNull();
  expect(peekGap(300, 0, 6)).toBeNull();
});
