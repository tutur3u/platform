// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import {
  clearLiveSession,
  type LiveSessionControls,
  type LiveSessionSnapshot,
  publishLiveSession,
  readLiveVoice,
  setLiveVoice,
} from '../../live-assistant/live-session-store';
import { MiraVoiceSetting } from './mira-voice-setting';

const controls = {
  start: vi.fn(),
  send: vi.fn(),
  stop: vi.fn(),
  decide: vi.fn(),
  openConsent: vi.fn(),
} satisfies LiveSessionControls;
const session = (status: string): LiveSessionSnapshot => ({
  meetingId: 'room',
  accountId: 'me',
  status,
  mode: undefined,
  transcript: [],
  reviews: [],
  error: undefined,
  accepted: false,
  audioSuppressed: false,
  meetingMicOn: false,
  controls,
});

beforeEach(() => {
  setLiveVoice('Aoede');
  Element.prototype.scrollIntoView ??= () => {};
});
afterEach(() => {
  cleanup();
  clearLiveSession(controls);
});

it('sets Mira’s voice in settings until a private session is live', async () => {
  act(() => publishLiveSession(session('idle')));
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <MiraVoiceSetting meetingId="room" accountId="me" />
    </NextIntlClientProvider>
  );
  const voice = screen.getByRole('combobox', {
    name: messages.meet.live.voice,
  });
  expect(voice.hasAttribute('disabled')).toBe(false);
  fireEvent.keyDown(voice, { key: 'ArrowDown' });
  fireEvent.keyDown(await screen.findByRole('option', { name: 'Kore' }), {
    key: 'Enter',
  });
  expect(readLiveVoice()).toBe('Kore');
  act(() => publishLiveSession(session('listening')));
  await waitFor(() =>
    expect(
      screen
        .getByRole('combobox', { name: messages.meet.live.voice })
        .hasAttribute('disabled')
    ).toBe(true)
  );
  expect(screen.getByText(messages.meet.live.voice_locked)).toBeTruthy();
});
