// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import viMessages from '../../../../../apps/meet/messages/vi.json';
import type { MeetRoomController } from '../call/lib/room-controller';
import {
  assistantLanguageLabel,
  roomLanguageToStore,
  useStoredRoomLanguage,
} from './assistant-language-setting';

type Room = MeetRoomController;
afterEach(cleanup);

it('names catalog languages in the viewer locale', () => {
  expect(assistantLanguageLabel('vi-VN', 'en')).toMatch(/Vietnamese/);
  expect(assistantLanguageLabel('cmn-CN', 'en')).toMatch(/Chinese/);
});

const hostState = (assistantLanguage?: string) => ({
  role: 'host' as const,
  classRole: undefined,
  ended: false,
  settingsFeatures: ['assistantLanguage'],
  selfUserId: 'host',
  participants: { host: {} } as unknown as Room['state']['participants'],
  settings: {
    shareNotes: false,
    assistantLanguage,
  } as Room['state']['settings'],
});

it('stores the host locale as the room language only while the room has none', () => {
  expect(roomLanguageToStore(hostState(), true, 'vi')).toBe('vi-VN');
  expect(roomLanguageToStore(hostState(), true, 'en-GB')).toBe('en-US');
  expect(roomLanguageToStore(hostState('en-US'), true, 'vi')).toBeUndefined();
  expect(roomLanguageToStore(hostState(), false, 'vi')).toBeUndefined();
  expect(
    roomLanguageToStore({ ...hostState(), role: 'speaker' }, true, 'vi')
  ).toBeUndefined();
  expect(
    roomLanguageToStore({ ...hostState(), ended: true }, true, 'vi')
  ).toBeUndefined();
  expect(
    roomLanguageToStore({ ...hostState(), settingsFeatures: [] }, true, 'vi')
  ).toBeUndefined();
  // The room takes the setting only from an admin who is present.
  expect(
    roomLanguageToStore({ ...hostState(), participants: {} }, true, 'vi')
  ).toBeUndefined();
  expect(
    roomLanguageToStore({ ...hostState(), selfUserId: null }, true, 'vi')
  ).toBeUndefined();
});

it('defers to a present host and lets a co-host store the fallback', () => {
  const state = {
    ...hostState(),
    classRole: 'cohost' as const,
    role: 'speaker' as const,
    selfUserId: 'cohost',
  };
  const participants = {
    cohost: { role: 'speaker' },
    host: { role: 'host' },
  } as unknown as Room['state']['participants'];
  expect(
    roomLanguageToStore({ ...state, participants }, true, 'vi')
  ).toBeUndefined();
  expect(
    roomLanguageToStore(
      {
        ...state,
        participants: { cohost: participants.cohost! },
      },
      true,
      'vi'
    )
  ).toBe('vi-VN');
});

it('stores the room language once when a host opens a room without one', () => {
  const updateSettings = vi.fn();
  const controller = (assistantLanguage?: string) =>
    ({
      state: hostState(assistantLanguage),
      connectionStatus: 'open',
      updateSettings,
    }) as unknown as Room;
  const { rerender } = renderHook(
    ({ room }: { room: Room }) => useStoredRoomLanguage(room),
    {
      initialProps: { room: controller() },
      wrapper: ({ children }) => (
        <NextIntlClientProvider
          locale="vi"
          timeZone="UTC"
          messages={viMessages}
        >
          {children}
        </NextIntlClientProvider>
      ),
    }
  );
  rerender({ room: controller() });
  expect(updateSettings).toHaveBeenCalledTimes(1);
  expect(updateSettings).toHaveBeenCalledWith({ assistantLanguage: 'vi-VN' });
  rerender({ room: controller('vi-VN') });
  expect(updateSettings).toHaveBeenCalledTimes(1);
});
