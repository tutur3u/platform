// @vitest-environment jsdom
import type { MeetRealtimePresence } from '@tuturuuu/realtime/meet';
import { cleanup, render } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it } from 'vitest';
import en from '../../../../../../apps/meet/messages/en.json';
import vi from '../../../../../../apps/meet/messages/vi.json';
import { ParticipantTile } from './participant-tile';

// The desktop app fills its floating window from Meet's page while the person
// shares a screen: `apps/desktop/app/src/preload/screen-share.cts` and
// `src/main/screen-share/rules.ts` there. Change those together with these.
afterEach(cleanup);
HTMLMediaElement.prototype.pause = () => {};

const tile = (props: { isSelf?: boolean; isSpeaking?: boolean }) => {
  const participant = {
    userId: 'peer',
    displayName: 'Minh Tran',
    media: { audioEnabled: true, videoEnabled: true, screenEnabled: false },
  } as MeetRealtimePresence;
  const { getByTestId } = render(
    <NextIntlClientProvider locale="en" messages={en}>
      <ParticipantTile participant={participant} {...props} />
    </NextIntlClientProvider>
  );
  const root = getByTestId('participant-peer-camera');
  return { root, video: root.querySelector('video') };
};

it('names the person on the tile and hides a camera that is off', () => {
  const { root, video } = tile({});
  expect(root.querySelector('span[title]')?.getAttribute('title')).toBe(
    'Minh Tran'
  );
  expect(video?.classList.contains('opacity-0')).toBe(true);
  expect(video?.classList.contains('-scale-x-100')).toBe(false);
  expect(root.classList.contains('ring-dynamic-green')).toBe(false);
});

it('marks who speaks and which tile is one’s own', () => {
  const { root, video } = tile({ isSelf: true, isSpeaking: true });
  expect(root.classList.contains('ring-dynamic-green')).toBe(true);
  expect(video?.classList.contains('-scale-x-100')).toBe(true);
});

it('keeps the names of the buttons that the app presses', () => {
  const names = [en, vi].map(({ meet: { call } }) => [
    [call.mute, call.unmute],
    [call.camera_off, call.camera_on],
    [call.share_screen, call.stop_sharing],
  ]);
  expect(names).toEqual([
    [
      ['Mute microphone', 'Unmute microphone'],
      ['Turn camera off', 'Turn camera on'],
      ['Share screen', 'Stop sharing'],
    ],
    [
      ['Tắt micro', 'Bật micro'],
      ['Tắt camera', 'Bật camera'],
      ['Chia sẻ màn hình', 'Dừng chia sẻ'],
    ],
  ]);
});
