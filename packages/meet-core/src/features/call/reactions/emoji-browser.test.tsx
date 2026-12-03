// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import EmojiBrowser from './emoji-browser';

afterEach(cleanup);

it('keeps Left and Right in the search field and lets Tab reach the grid', () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  const { container } = render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <EmojiBrowser onPick={vi.fn()} />
    </NextIntlClientProvider>
  );
  const search = screen.getByRole('searchbox', {
    name: messages.meet.call.reaction_search,
  });
  const reached: string[] = [];
  const listen = (event: KeyboardEvent) => reached.push(event.key);
  document.addEventListener('keydown', listen);
  try {
    for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowDown', 'Enter'])
      fireEvent.keyDown(search, { key });
  } finally {
    document.removeEventListener('keydown', listen);
  }
  // The picker reads its grid keys from the document.
  expect(reached).toEqual(['ArrowDown', 'Enter']);
  const viewport = container.querySelector('[frimousse-viewport]');
  expect(viewport?.getAttribute('tabindex')).toBe('0');
  // The grid's Tab stop is a named group, so a screen reader knows where it is.
  expect(viewport?.getAttribute('role')).toBe('group');
  expect(viewport?.getAttribute('aria-label')).toBe(
    messages.meet.call.reaction_more
  );
  vi.unstubAllGlobals();
});
