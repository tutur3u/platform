// @vitest-environment jsdom
import type { MeetRealtimePresence } from '@tuturuuu/realtime/meet';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';

vi.mock('../lib/media-playback', () => ({
  // The browser blocks every media element on attach.
  attachMediaPlayback: (
    _element: unknown,
    _stream: unknown,
    onBlocked?: (blocked: boolean) => void
  ) => {
    onBlocked?.(true);
    return () => undefined;
  },
}));

import { createCallAudio } from '../lib/call-audio';
import { ParticipantTile } from './participant-tile';
import { CallAudio } from './stage-audio';

afterEach(cleanup);

class FakeStream {
  constructor(private readonly tracks: unknown[] = []) {}
  getTracks() {
    return this.tracks;
  }
  getAudioTracks() {
    return this.tracks;
  }
  getVideoTracks() {
    return [];
  }
}
(globalThis as { MediaStream?: unknown }).MediaStream = FakeStream;
const play = vi.fn(() => Promise.resolve());
HTMLMediaElement.prototype.play = play;
HTMLMediaElement.prototype.pause = () => {};

const participant = {
  userId: 'peer',
  displayName: 'Peer',
  media: { audioEnabled: true, videoEnabled: false, screenEnabled: false },
} as MeetRealtimePresence;

const track = {
  kind: 'audio',
  addEventListener() {},
  removeEventListener() {},
  stop() {},
} as unknown as MediaStreamTrack;

it('reports blocked call audio and clears it once a press plays the feed', async () => {
  const store = createCallAudio();
  const { unmount } = render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <CallAudio
        remoteMedia={{ peer: { audio: track } }}
        audio={{ store, suppressed: false }}
      />
    </NextIntlClientProvider>
  );
  expect([...store.getSnapshot().blocked]).toEqual(['peer:camera']);
  await act(async () => {
    store.resume();
  });
  expect(play).toHaveBeenCalled();
  expect(store.getSnapshot().blocked.size).toBe(0);
  unmount();
});

it('retries through the call pipeline from the tile chip', () => {
  const resume = vi.fn();
  const view = render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <ParticipantTile
        participant={participant}
        playbackBlocked
        onResumePlayback={resume}
        resumePlaybackLabel="Play meeting audio"
        stream={new FakeStream([track]) as unknown as MediaStream}
      />
    </NextIntlClientProvider>
  );
  fireEvent.click(view.getByRole('button', { name: 'Play meeting audio' }));
  expect(resume).toHaveBeenCalledTimes(1);
});

it('shows no retry while the call pipeline plays the feed', () => {
  const view = render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <ParticipantTile
        participant={participant}
        resumePlaybackLabel="Play meeting audio"
        stream={new FakeStream([track]) as unknown as MediaStream}
      />
    </NextIntlClientProvider>
  );
  expect(view.queryByRole('button', { name: 'Play meeting audio' })).toBeNull();
});

it('centres the resume-audio action clear of the tile corners', () => {
  const view = render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <ParticipantTile
        participant={participant}
        playbackBlocked
        resumePlaybackLabel="Play meeting audio"
        stream={new FakeStream([track]) as unknown as MediaStream}
      />
    </NextIntlClientProvider>
  );
  const resume = view.getByRole('button', { name: 'Play meeting audio' });
  const position = resume.className.split(/\s+/);
  expect(position).toEqual(
    expect.arrayContaining(['top-1/2', 'left-1/2', '-translate-x-1/2'])
  );
});

it('keeps the resume-audio name when a narrow tile shows only its icon', () => {
  const view = render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <ParticipantTile
        participant={participant}
        playbackBlocked
        resumePlaybackLabel="Play meeting audio"
        stream={new FakeStream([track]) as unknown as MediaStream}
      />
    </NextIntlClientProvider>
  );
  const resume = view.getByRole('button', { name: 'Play meeting audio' });
  // It never grows past the tile, and the label truncates rather than clips.
  expect(resume.className).toContain('max-w-[calc(100%-1rem)]');
  const label = view.getByText('Play meeting audio');
  expect(label.className).toContain('truncate');
  // Below a 12rem tile the label is read but not shown: icon only.
  expect(label.className).toContain('@max-[12rem]:sr-only');
  expect(resume.className).toContain('@max-[12rem]:size-9');
  expect(resume.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
});
