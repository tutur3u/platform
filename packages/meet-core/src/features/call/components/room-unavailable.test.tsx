// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { AnchorHTMLAttributes } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import en from '../../../../../../apps/meet/messages/en.json';
import vi_ from '../../../../../../apps/meet/messages/vi.json';
import parleyEn from '../../../../../../apps/parley/messages/en.json';
import { RoomUnavailable } from './room-unavailable';

vi.mock('next/link', () => ({
  default: (props: AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props} />,
}));

afterEach(cleanup);

const RETURN_TO = '/vi/r/abc123';

function show(messages: typeof en) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <RoomUnavailable returnTo={RETURN_TO} />
    </NextIntlClientProvider>
  );
}

it('INV-09: names no meeting, scenario or error and offers retry, sign-in and back', () => {
  const reload = vi.fn();
  vi.stubGlobal('location', { ...window.location, reload });
  const view = show(en);
  const t = en.meet.public;
  expect(
    screen.getByRole('heading', { level: 1, name: t.unavailable_title })
  ).toBeTruthy();
  expect(screen.getByText(t.unavailable_hint)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: t.retry }));
  expect(reload).toHaveBeenCalledOnce();
  expect(
    screen.getByRole('link', { name: t.sign_in }).getAttribute('href')
  ).toBe(`/login?next=${encodeURIComponent(RETURN_TO)}`);
  expect(
    screen.getByRole('link', { name: t.unavailable_back }).getAttribute('href')
  ).toBe('/');
  const text = view.container.textContent ?? '';
  for (const leak of ['Weekly sync', 'Supplier negotiation', '503', 'Error'])
    expect(text).not.toContain(leak);
  vi.unstubAllGlobals();
});

it('INV-09: ships the unavailable copy in every bundle that renders the room', () => {
  for (const messages of [en, vi_, parleyEn]) {
    const t = messages.meet.public as Record<string, string>;
    for (const key of [
      'unavailable_title',
      'unavailable_hint',
      'unavailable_back',
    ])
      expect(t[key]?.trim()).toBeTruthy();
  }
  show(parleyEn as typeof en);
  expect(screen.getByRole('heading', { level: 1 })).toBeTruthy();
});
