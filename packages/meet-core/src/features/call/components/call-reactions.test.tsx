// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import en from '../../../../../../apps/meet/messages/en.json';
import { CallReactionsMenu, ReactionPicker } from './call-reactions';

vi.mock('../reactions/emoji-browser', () => ({
  default: ({ onPick }: { onPick: (emoji: string) => void }) => (
    <button type="button" onClick={() => onPick('\u{1F984}')}>
      unicorn
    </button>
  ),
}));

const call = en.meet.call;
const RECENT_KEY = 'meet:recent-reaction-emoji';

beforeEach(() => localStorage.clear());
afterEach(cleanup);

function renderMenu(reactEmoji?: (emoji: string) => void) {
  const react = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={en}>
      <CallReactionsMenu react={react} reactEmoji={reactEmoji} />
    </NextIntlClientProvider>
  );
  fireEvent.click(screen.getByRole('button', { name: call.reactions }));
  return react;
}

it('sends a reaction and closes the popover in one tap', () => {
  const react = renderMenu();
  fireEvent.click(screen.getByRole('button', { name: call.reaction_heart }));
  expect(react).toHaveBeenCalledWith('heart');
  expect(
    screen.queryByRole('button', { name: call.reaction_heart })
  ).toBeNull();
});

it('offers no custom emoji where the room does not accept them', () => {
  renderMenu();
  expect(screen.queryByRole('button', { name: call.reaction_more })).toBeNull();
});

it('sends a custom emoji from the browser, closes, and remembers it', async () => {
  const reactEmoji = vi.fn();
  renderMenu(reactEmoji);
  const more = screen.getByRole('button', { name: call.reaction_more });
  expect(more.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(more);
  fireEvent.click(await screen.findByRole('button', { name: 'unicorn' }));
  expect(reactEmoji).toHaveBeenCalledWith('\u{1F984}');
  expect(screen.queryByRole('button', { name: call.reaction_more })).toBeNull();
  expect(JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]')).toEqual([
    '\u{1F984}',
  ]);
  // The next open offers it beside the built-in reactions.
  fireEvent.click(screen.getByRole('button', { name: call.reactions }));
  fireEvent.click(
    screen.getByRole('button', {
      name: call.reaction_custom.replace('{emoji}', '\u{1F984}'),
    })
  );
  expect(reactEmoji).toHaveBeenCalledTimes(2);
});

it('ignores remembered entries that are not one emoji', () => {
  localStorage.setItem(
    RECENT_KEY,
    JSON.stringify(['<img src=x>', 'hello', '\u{1F44D}', 42])
  );
  render(
    <NextIntlClientProvider locale="en" messages={en}>
      <ReactionPicker react={vi.fn()} reactEmoji={vi.fn()} />
    </NextIntlClientProvider>
  );
  // Six built-in reactions, one remembered emoji and the "+".
  expect(screen.getAllByRole('button')).toHaveLength(8);
});
