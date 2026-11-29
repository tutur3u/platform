// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it } from 'vitest';
import messages from '../../../../../apps/meet/messages/en.json';
import vietnamese from '../../../../../apps/meet/messages/vi.json';
import {
  type EventRoomBlockedResolution,
  EventRoomJoinState,
} from './event-room-join-state';

const copy = messages.meet.event_rooms;

function show(
  resolution: EventRoomBlockedResolution,
  locale: 'en' | 'vi' = 'en'
) {
  render(
    <NextIntlClientProvider
      locale={locale}
      messages={locale === 'en' ? messages : vietnamese}
    >
      <EventRoomJoinState resolution={resolution} returnTo="/e/edufest-meet" />
    </NextIntlClientProvider>
  );
}

afterEach(cleanup);

describe('EventRoomJoinState', () => {
  it('tells guests an archived event has ended without a join action', () => {
    show({ status: 'room_archived' });
    expect(
      screen.getByRole('heading', { name: copy.archived_title })
    ).toBeTruthy();
    expect(screen.getByText(copy.archived_hint)).toBeTruthy();
    expect(
      screen.getByRole('link', { name: copy.go_to_meet }).getAttribute('href')
    ).toBe('/');
    expect(screen.queryByRole('link', { name: copy.sign_in })).toBeNull();
  });

  it('shows the archived state in Vietnamese', () => {
    show({ status: 'room_archived' }, 'vi');
    expect(
      screen.getByRole('heading', {
        name: vietnamese.meet.event_rooms.archived_title,
      })
    ).toBeTruthy();
  });

  it('asks signed-out viewers to sign in and returns them to the event link', () => {
    show({ status: 'sign_in_required' });
    expect(
      screen.getByRole('link', { name: copy.sign_in }).getAttribute('href')
    ).toBe('/login?next=%2Fe%2Fedufest-meet');
  });

  it('offers another account when the signed-in account is not allowed', () => {
    show({ status: 'access_denied' });
    expect(
      screen.getByRole('heading', { name: copy.not_allowlisted_title })
    ).toBeTruthy();
    expect(
      screen.getByRole('link', { name: copy.switch_account })
    ).toBeTruthy();
  });

  it('offers a retry while joins are paused or event rooms are off', () => {
    for (const status of ['room_disabled', 'feature_disabled'] as const) {
      show({ status });
      expect(
        screen.getByRole('link', { name: copy.retry }).getAttribute('href')
      ).toBe('/e/edufest-meet');
      cleanup();
    }
  });
});
