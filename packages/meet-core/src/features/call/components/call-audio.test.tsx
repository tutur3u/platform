// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { type CallAudioSettings, createCallAudio } from '../lib/call-audio';
import { usePrimeCallAudio } from '../lib/call-audio-pool';
import { INITIAL_CALL_STATE } from '../lib/call-state';
import type { RemoteMedia } from '../lib/remote-streams';
import type { MeetRoomController } from '../lib/room-controller';
import { CallStage } from './call-stage';
import { CallAudio } from './stage-audio';

class FakeStream {
  constructor(private readonly tracks: MediaStreamTrack[] = []) {}
  getTracks() {
    return this.tracks;
  }
  getAudioTracks() {
    return this.tracks.filter((track) => track.kind === 'audio');
  }
  getVideoTracks() {
    return this.tracks.filter((track) => track.kind === 'video');
  }
}
const track = (kind: 'audio' | 'video') =>
  Object.assign(new EventTarget(), { kind }) as MediaStreamTrack;

beforeEach(() => {
  vi.stubGlobal('MediaStream', FakeStream);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const person = (userId: string, screenEnabled = false) => ({
  userId,
  displayName: userId,
  media: { audioEnabled: true, videoEnabled: true, screenEnabled },
});

function Call({
  remoteMedia,
  audio,
  stage,
}: {
  remoteMedia: RemoteMedia;
  audio: CallAudioSettings;
  stage: boolean;
}) {
  const room = {
    remoteMedia,
    state: {
      ...INITIAL_CALL_STATE,
      selfUserId: 'me',
      participants: { me: person('me'), peer: person('peer', true) },
    },
  } as unknown as MeetRoomController;
  return (
    <NextIntlClientProvider locale="en" messages={messages}>
      <CallAudio remoteMedia={remoteMedia} audio={audio} />
      {stage && (
        <CallStage
          room={room}
          audio={audio}
          layout="auto"
          focus={null}
          onFocus={vi.fn()}
          onChat={vi.fn()}
        />
      )}
    </NextIntlClientProvider>
  );
}

const feed = (key: string) =>
  document.querySelector<HTMLAudioElement>(`audio[data-stage-audio="${key}"]`);

it('keeps every remote feed playing when the stage and its tiles unmount', () => {
  const microphone = track('audio');
  const remoteMedia = { peer: { audio: microphone, video: track('video') } };
  const audio = { store: createCallAudio(), suppressed: false };
  const { rerender } = render(
    <Call remoteMedia={remoteMedia} audio={audio} stage />
  );
  const element = feed('peer:camera');
  expect(element?.srcObject).toBeInstanceOf(FakeStream);
  // Exactly one player per feed: the tile never adds a second one.
  expect(document.querySelectorAll('audio')).toHaveLength(1);

  // An activity, a layout without the stage or a phone sheet unmounts it.
  rerender(<Call remoteMedia={remoteMedia} audio={audio} stage={false} />);
  expect(feed('peer:camera')).toBe(element);
  const stream = element?.srcObject as unknown as FakeStream | undefined;
  expect(stream?.getAudioTracks()).toEqual([microphone]);

  rerender(<Call remoteMedia={remoteMedia} audio={audio} stage />);
  expect(feed('peer:camera')).toBe(element);
  expect(document.querySelectorAll('audio')).toHaveLength(1);
});

it('starts a newly joined speaker without any stage or tile mounted', () => {
  const audio = { store: createCallAudio(), suppressed: false };
  const { rerender } = render(
    <Call remoteMedia={{}} audio={audio} stage={false} />
  );
  expect(document.querySelectorAll('audio')).toHaveLength(0);
  rerender(
    <Call
      remoteMedia={{ peer: { audio: track('audio') } }}
      audio={audio}
      stage={false}
    />
  );
  expect(feed('peer:camera')?.muted).toBe(false);
  expect(HTMLMediaElement.prototype.play).toHaveBeenCalled();
});

it('keeps echo protection: same-room and trial mics, and shared audio, stay muted', () => {
  const remoteMedia = {
    peer: { audio: track('audio'), screen_audio: track('audio') },
    other: { audio: track('audio') },
  };
  const base = { store: createCallAudio(), suppressed: false };
  const { rerender } = render(
    <Call
      remoteMedia={remoteMedia}
      audio={{ ...base, sameRoomMutedMics: new Set(['peer']) }}
      stage={false}
    />
  );
  // Only the in-room microphone is muted; that person's screen audio plays.
  expect(feed('peer:camera')?.muted).toBe(true);
  expect(feed('peer:screen')?.muted).toBe(false);
  expect(feed('other:camera')?.muted).toBe(false);

  rerender(
    <Call
      remoteMedia={remoteMedia}
      audio={{ ...base, trialMutedMics: new Map([['other', 'trial']]) }}
      stage={false}
    />
  );
  expect(feed('peer:camera')?.muted).toBe(false);
  expect(feed('other:camera')?.muted).toBe(true);

  rerender(
    <Call
      remoteMedia={remoteMedia}
      audio={{ ...base, suppressed: true }}
      stage={false}
    />
  );
  for (const key of ['peer:camera', 'peer:screen', 'other:camera'])
    expect(feed(key)?.muted).toBe(true);
});

function Primed(props: { remoteMedia: RemoteMedia; audio: CallAudioSettings }) {
  usePrimeCallAudio();
  return <Call {...props} stage={false} />;
}

it('plays a speaker who joins while hidden on an element unlocked by an earlier press', () => {
  // WebKit starts playback in a hidden page only on an element first played
  // inside a user press, such as the Join click.
  const unlocked = new Set<HTMLMediaElement>();
  let pressing = false;
  vi.mocked(HTMLMediaElement.prototype.play).mockImplementation(function (
    this: HTMLMediaElement
  ) {
    if (pressing) unlocked.add(this);
    return Promise.resolve();
  });
  const audio = { store: createCallAudio(), suppressed: false };
  const { rerender } = render(<Primed remoteMedia={{}} audio={audio} />);
  pressing = true;
  fireEvent.pointerDown(document.body);
  pressing = false;
  expect(unlocked.size).toBeGreaterThan(0);

  rerender(
    <Primed remoteMedia={{ peer: { audio: track('audio') } }} audio={audio} />
  );
  const first = feed('peer:camera');
  expect(first && unlocked.has(first)).toBe(true);

  // A feed that ends hands its element back, still unlocked, to the next one.
  rerender(<Primed remoteMedia={{}} audio={audio} />);
  expect(document.querySelectorAll('audio')).toHaveLength(0);
  rerender(
    <Primed remoteMedia={{ next: { audio: track('audio') } }} audio={audio} />
  );
  const next = feed('next:camera');
  expect(next && unlocked.has(next)).toBe(true);
  expect(next?.muted).toBe(false);
});
