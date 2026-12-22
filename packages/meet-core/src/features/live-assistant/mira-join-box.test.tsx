// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../apps/meet/messages/en.json';
import { useRememberMiraJoin } from './mira-join-box';
import {
  carriesMiraJoinTouch,
  forgetMiraJoinChoice,
  markMiraJoinChoiceApplied,
  peekMiraJoinChoice,
  prefersMiraOff,
  rememberMiraJoinChoice,
  rememberMiraPreference,
} from './mira-join-choice';

const wrapper = ({ children }: { children: ReactNode }) => (
  <NextIntlClientProvider locale="en" messages={messages}>
    {children}
  </NextIntlClientProvider>
);
const remember = () =>
  renderHook(() => useRememberMiraJoin(), { wrapper }).result.current;
/** A box the person set themselves. */
const own = (ticked: boolean) => ({ ticked, touched: true });

beforeEach(() => {
  sessionStorage.clear();
  forgetMiraJoinChoice('room');
});
afterEach(() => vi.restoreAllMocks());

it('keeps an untick from the join screen to seed the lobby and record off', async () => {
  await remember()('room', own(false), 5);
  // The lobby seeds its box from it without consuming it.
  expect(peekMiraJoinChoice('room')).toMatchObject({
    ticked: false,
    touched: true,
    locale: 'en',
    seenRevision: 5,
    textHash: expect.stringMatching(/^[0-9a-f]{64}$/),
  });
  // Peeking never consumes it; recording marks it for one acceptance only.
  expect(prefersMiraOff('room')).toBe(true);
  markMiraJoinChoiceApplied('room', 4);
  expect(peekMiraJoinChoice('room')).toMatchObject({
    ticked: false,
    appliedRevision: 4,
  });
  // Turning Mira on in the call changes the preset for later boxes.
  rememberMiraPreference('room', true);
  expect(prefersMiraOff('room')).toBe(false);
});

it.each([false, true])(
  'keeps nothing for a box left as it started (ticked: %s)',
  async (ticked) => {
    await remember()('room', { ticked, touched: false }, 5);
    expect(peekMiraJoinChoice('room')).toBeNull();
    expect(prefersMiraOff('room')).toBe(false);
  }
);

it('drops an earlier tick when the box shown now is left unticked', async () => {
  await remember()('room', own(true), 5);
  await remember()('room', { ticked: false, touched: false }, 5);
  expect(peekMiraJoinChoice('room')).toBeNull();
  // An earlier untick stays: it only ever keeps Mira off.
  await remember()('room', own(false), 5);
  await remember()('room', { ticked: false, touched: false }, 5);
  expect(prefersMiraOff('room')).toBe(true);
});

it('carries only the same answer, and never one made in a call', async () => {
  expect(carriesMiraJoinTouch('room', false)).toBe(false);
  await remember()('room', own(true), 5);
  expect(carriesMiraJoinTouch('room', true)).toBe(true);
  expect(carriesMiraJoinTouch('room', false)).toBe(false);
  rememberMiraPreference('room', true);
  expect(carriesMiraJoinTouch('room', true)).toBe(false);
});

it('never rejects, so remembering can never block a join', async () => {
  vi.spyOn(crypto.subtle, 'digest').mockRejectedValue(new Error('no crypto'));
  await expect(remember()('room', own(true))).resolves.toBeUndefined();
  // Without a hash the choice is kept but never evidenced as on.
  expect(peekMiraJoinChoice('room')).toMatchObject({
    ticked: true,
    textHash: '',
  });
  // A failed hash still keeps an untick for every later box.
  await remember()('room', own(false));
  expect(prefersMiraOff('room')).toBe(true);
  expect(peekMiraJoinChoice('room')?.textHash).toBe('');
  vi.restoreAllMocks();
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('private mode');
  });
  await expect(remember()('room', own(false))).resolves.toBeUndefined();
  // Memory keeps the untick for this page when storage fails.
  expect(prefersMiraOff('room')).toBe(true);
});

it('ignores a stale or malformed remembered choice', () => {
  rememberMiraJoinChoice('room', {
    ticked: true,
    textHash: 'a'.repeat(64),
    locale: 'en',
    seenRevision: 0,
  });
  const later = Date.now() + 7 * 60 * 60 * 1000;
  vi.spyOn(Date, 'now').mockReturnValue(later);
  expect(peekMiraJoinChoice('room')).toBeNull();
  vi.restoreAllMocks();
  forgetMiraJoinChoice('room');
  sessionStorage.setItem('meet-mira-join:room', '{"ticked":"yes"}');
  expect(peekMiraJoinChoice('room')).toBeNull();
});

it('keeps an untick through a reload, which keeps storage but not memory', async () => {
  rememberMiraJoinChoice('room', {
    ticked: false,
    textHash: 'a'.repeat(64),
    locale: 'en',
    seenRevision: 1,
  });
  vi.resetModules();
  const fresh = await import('./mira-join-choice');
  expect(fresh.prefersMiraOff('room')).toBe(true);
  expect(fresh.peekMiraJoinChoice('room')).toMatchObject({ seenRevision: 1 });
});

it('replaces the Join state outright when the person chooses in the call', () => {
  rememberMiraJoinChoice('room', {
    ticked: true,
    textHash: 'a'.repeat(64),
    locale: 'en',
    seenRevision: 2,
  });
  rememberMiraPreference('room', false);
  expect(peekMiraJoinChoice('room')).toMatchObject({
    ticked: false,
    textHash: '',
    locale: 'en',
    seenRevision: -1,
  });
});
