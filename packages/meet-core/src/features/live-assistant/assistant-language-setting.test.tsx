// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../apps/meet/messages/en.json';
import viMessages from '../../../../../apps/meet/messages/vi.json';
import {
  AssistantLanguageSetting,
  assistantLanguageLabel,
  roomSupportsAssistantLanguage,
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
