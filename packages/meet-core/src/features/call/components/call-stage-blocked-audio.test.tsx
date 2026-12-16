// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { MEET_ASSISTANT_USER_ID } from '@tuturuuu/realtime/meet';
import { type CallAudioSettings, createCallAudio } from '../lib/call-audio';
import { INITIAL_CALL_STATE } from '../lib/call-state';
import type { MeetRoomController } from '../lib/room-controller';
import { idleCallAudioCount, usePrimeCallAudio } from '../lib/call-audio-pool';
import { StagePeopleOffContext } from '../stage-layout/stage-people-off-context';
import { CallStage } from './call-stage';
import { CallAudio } from './stage-audio';

const mocks = vi.hoisted(() => ({ phone: true }));
vi.mock('../phone/use-phone-chrome', () => ({
  usePhoneChrome: () => mocks.phone,
}));
vi.mock('./participant-tile', () => ({
  ParticipantTile: ({
    focusKey,
    playbackBlocked,
  }: {
    focusKey: string;
    playbackBlocked?: boolean;
  }) => (
    <div data-testid={focusKey} data-blocked={playbackBlocked || undefined} />
  ),
}));

const call = messages.meet.call;
const person = (userId: string) => ({
  userId,
  displayName: userId,
  media: { audioEnabled: true, videoEnabled: true, screenEnabled: false },
});

function renderStage(audio: CallAudioSettings, peopleOff = false) {
  const ids = ['me', 'u1', 'u2', 'u3', 'u4', 'u5'];
  const room = {
    remoteMedia: {},
    state: {
      ...INITIAL_CALL_STATE,
      selfUserId: 'me',
      participants: Object.fromEntries(ids.map((id) => [id, person(id)])),
    },
  } as unknown as MeetRoomController;
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <CallAudio remoteMedia={{}} audio={audio} />
      <StagePeopleOffContext.Provider value={peopleOff}>
        <CallStage
          audio={audio}
          focus={null}
          layout="auto"
          onChat={vi.fn()}
          onFocus={vi.fn()}
          room={room}
        />
      </StagePeopleOffContext.Provider>
    </NextIntlClientProvider>
  );
}
const settings = (): CallAudioSettings => ({
  store: createCallAudio(),
  suppressed: false,
});

beforeEach(() => {
  mocks.phone = true;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const resume = () => screen.queryByRole('button', { name: call.resume_audio });

it('offers one Play meeting audio press when only filmstrip tiles are blocked', () => {
  const audio = settings();
  renderStage(audio);
  expect(resume()).toBeNull();
  act(() => {
    audio.store.setBlocked('u4:camera', true);
    audio.store.setBlocked('u5:camera', true);
  });
  const button = resume() as HTMLElement;
  expect(button).toBeTruthy();
  expect(button.className).toContain('h-11');
  expect(screen.getByTestId('u4:camera').dataset.blocked).toBe('true');
});

it('retries every blocked feed in the one press', () => {
  const audio = settings();
  renderStage(audio);
  const plays = (['u4:camera', 'u5:camera'] as const).map((key) => {
    const element = document.createElement('audio');
    element.play = vi.fn(() => Promise.resolve());
    audio.store.register(key, element);
    return element.play;
  });
  act(() => {
    audio.store.setBlocked('u4:camera', true);
    audio.store.setBlocked('u5:camera', true);
  });
  (resume() as HTMLElement).click();
  for (const play of plays) expect(play).toHaveBeenCalledTimes(1);
});

it('hides once every blocked feed reports clear', () => {
  const audio = settings();
  renderStage(audio);
  act(() => {
    audio.store.setBlocked('u4:camera', true);
    audio.store.setBlocked('u5:camera', true);
    audio.store.setBlocked('u4:camera', false);
  });
  expect(resume()).toBeTruthy();
  act(() => audio.store.setBlocked('u5:camera', false));
  expect(resume()).toBeNull();
});

it('leaves visible desktop tiles to their own chip and covers only the rest', () => {
  mocks.phone = false;
  const audio = settings();
  renderStage(audio);
  act(() => audio.store.setBlocked('u4:camera', true));
  expect(resume()).toBeNull();
  expect(screen.getByTestId('u4:camera').dataset.blocked).toBe('true');
  // Mira's room voice has no tile, so the call offers the press.
  act(() => audio.store.setBlocked(`${MEET_ASSISTANT_USER_ID}:camera`, true));
  expect(resume()).toBeTruthy();
});

it('offers the call-level press while the layout folds the people away', () => {
  mocks.phone = false;
  const audio = settings();
  renderStage(audio, true);
  // The tile and its chip are folded out of reach (pill, hidden overlay or rail).
  act(() => audio.store.setBlocked('u4:camera', true));
  expect(resume()).toBeTruthy();
});

it('plays Mira room voice through the call pipeline without a tile or stage', () => {
  mocks.phone = false;
  vi.stubGlobal(
    'MediaStream',
    class {
      constructor(public tracks: MediaStreamTrack[]) {}
    }
  );
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  const miraTrack = new EventTarget() as MediaStreamTrack;
  const { container } = render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <CallAudio
        remoteMedia={{ [MEET_ASSISTANT_USER_ID]: { audio: miraTrack } }}
        audio={settings()}
      />
    </NextIntlClientProvider>
  );
  expect(container.querySelectorAll('audio[data-stage-audio]').length).toBe(1);
});

function Shell({ audio }: { audio: CallAudioSettings }) {
  usePrimeCallAudio();
  return (
    <NextIntlClientProvider locale="en" messages={messages}>
      <CallAudio remoteMedia={{}} audio={audio} />
    </NextIntlClientProvider>
  );
}

it('offers the press with no stage mounted, and that press unlocks more players', () => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  const audio = settings();
  render(<Shell audio={audio} />);
  const element = document.createElement('audio');
  const play = vi.fn(() => Promise.resolve());
  element.play = play;
  audio.store.register('u1:camera', element);
  // A feed on a fresh element: every unlocked player was already in use.
  act(() => audio.store.setBlocked('u1:camera', true));
  const button = resume() as HTMLElement;
  expect(button).toBeTruthy();
  const before = idleCallAudioCount();
  fireEvent.pointerDown(button);
  fireEvent.click(button);
  expect(play).toHaveBeenCalledTimes(1);
  expect(idleCallAudioCount()).toBeGreaterThan(before);
});

it('drops a blocked feed that already ended instead of keeping a dead press', () => {
  const audio = settings();
  render(<Shell audio={audio} />);
  act(() => audio.store.setBlocked('gone:camera', true));
  act(() => (resume() as HTMLElement).click());
  expect(resume()).toBeNull();
});
