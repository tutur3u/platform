// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const intl = vi.hoisted(() => ({ locale: 'en' }));
vi.mock('next-intl', () => ({ useLocale: () => intl.locale }));

import {
  MeetToolProvider,
  type MeetToolContextValue,
  useRoomContentLocale,
} from './context';
import { meetToolRoom } from './use-meet-tools';

afterEach(() => {
  cleanup();
  intl.locale = 'en';
});

function Probe() {
  return <span data-testid="locale">{useRoomContentLocale()}</span>;
}

const context = (language?: 'en' | 'vi') =>
  ({ meetingId: 'm', language, close: () => {} }) as MeetToolContextValue;

it('writes room-shared AI output in the room language', () => {
  render(
    <MeetToolProvider value={context('vi')}>
      <Probe />
    </MeetToolProvider>
  );
  expect(screen.getByTestId('locale').textContent).toBe('vi');
});

it('falls back to the viewer locale without a room language', () => {
  intl.locale = 'vi';
  render(
    <MeetToolProvider value={context()}>
      <Probe />
    </MeetToolProvider>
  );
  expect(screen.getByTestId('locale').textContent).toBe('vi');
  cleanup();
  intl.locale = 'fr';
  render(<Probe />);
  expect(screen.getByTestId('locale').textContent).toBe('en');
});

it('reads the room language from the call settings', () => {
  const room = (assistantLanguage?: string) =>
    meetToolRoom({
      selfUserId: 'u',
      participants: {},
      settingsClockSkew: undefined,
      settings: { shareNotes: false, assistantLanguage },
    } as Parameters<typeof meetToolRoom>[0]).language;
  expect(room('vi-VN')).toBe('vi');
  expect(room('en-US')).toBe('en');
  expect(room('ja-JP')).toBeUndefined();
  expect(room()).toBeUndefined();
});
