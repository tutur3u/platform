// @vitest-environment jsdom
import { cleanup, render, renderHook, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../apps/meet/messages/en.json';
import viMessages from '../../../../../apps/meet/messages/vi.json';
import {
  AssistantLanguageSetting,
  assistantLanguageLabel,
  roomLanguageToStore,
  roomSupportsAssistantLanguage,
  useStoredRoomLanguage,
} from './assistant-language-setting';

type Room = Parameters<typeof AssistantLanguageSetting>[0]['room'];
const room = (assistantLanguage?: string) =>
  ({
    state: { settings: { shareNotes: false, assistantLanguage } },
    updateSettings: vi.fn(),
  }) as unknown as Room;
afterEach(cleanup);

it('shows the stored meeting language to every participant', () => {
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <AssistantLanguageSetting room={room('vi-VN')} canManage />
    </NextIntlClientProvider>
  );
  const trigger = screen.getByRole('combobox', {
    name: messages.meet.live.language,
  });
  expect(trigger.textContent).toBe(assistantLanguageLabel('vi-VN', 'en'));
  expect(screen.getByText(/next time Mira joins/)).toBeTruthy();
});

it('defaults to the viewer locale and stays read-only for participants', () => {
  render(
    <NextIntlClientProvider locale="vi" timeZone="UTC" messages={viMessages}>
      <AssistantLanguageSetting room={room()} canManage={false} />
    </NextIntlClientProvider>
  );
  const trigger = screen.getByRole('combobox', {
    name: viMessages.meet.live.language,
  });
  expect(trigger.textContent).toBe(assistantLanguageLabel('vi-VN', 'vi'));
  expect(trigger.hasAttribute('disabled')).toBe(true);
  expect(
    screen.getByText(new RegExp(viMessages.meet.live.language_readonly))
  ).toBeTruthy();
});

it('hides the picker until the room announces the setting', () => {
  expect(roomSupportsAssistantLanguage({ settingsFeatures: undefined })).toBe(
    false
  );
  expect(roomSupportsAssistantLanguage({ settingsFeatures: ['joinQr'] })).toBe(
    false
  );
  expect(
    roomSupportsAssistantLanguage({
      settingsFeatures: ['joinQr', 'assistantLanguage'],
    })
  ).toBe(true);
});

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
