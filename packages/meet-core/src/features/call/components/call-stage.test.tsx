// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { createCallAudio } from '../lib/call-audio';
import { INITIAL_CALL_STATE } from '../lib/call-state';
import type { MeetRoomController } from '../lib/room-controller';
import { CallStage } from './call-stage';
import { CallAudio } from './stage-audio';

const audioTrack = () =>
  Object.assign(new EventTarget(), { kind: 'audio' }) as MediaStreamTrack;

vi.mock('./participant-tile', () => ({
  ParticipantTile: ({
    focusKey,
    className,
  }: {
    focusKey: string;
    className: string;
  }) => <div data-testid={focusKey} className={className} />,
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('puts pinned, sharing and speaking tiles first while every feed keeps its call audio', () => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  vi.stubGlobal(
    'MediaStream',
    class {
      constructor(private readonly tracks: MediaStreamTrack[]) {}
      getTracks() {
        return this.tracks;
      }
    }
  );
  const names = Array.from({ length: 50 }, (_, index) => `p${index + 1}`);
  const participants = Object.fromEntries(
    names.map((userId) => [
      userId,
      {
        userId,
        displayName: userId,
        media: {
          audioEnabled: true,
          videoEnabled: true,
          screenEnabled: userId === 'p49',
        },
      },
    ])
  );
  const remoteMedia = Object.fromEntries(
    names.map((userId) => [
      userId,
      {
        audio: audioTrack(),
        ...(userId === 'p49' ? { screen_audio: audioTrack() } : {}),
      },
    ])
  );
  const setStageVideoWindow = vi.fn();
  const room = {
    setStageVideoWindow,
    remoteMedia,
    state: { ...INITIAL_CALL_STATE, participants, recentSpeakerIds: ['p48'] },
  } as unknown as MeetRoomController;
  const callAudio = { store: createCallAudio(), suppressed: false };
  const { container } = render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <CallAudio remoteMedia={remoteMedia as never} audio={callAudio} />
      <CallStage
        room={room}
        audio={callAudio}
        layout="grid"
        focus="p50:camera"
        onFocus={vi.fn()}
        onChat={vi.fn()}
      />
    </NextIntlClientProvider>
  );
  expect(screen.getByText('Page 1 of 7')).toBeDefined();
  expect(screen.getAllByTestId(/^(p\d+):(camera|screen)$/)).toHaveLength(9);
  expect(
    screen
      .getAllByTestId(/^(p\d+):(camera|screen)$/)
      .slice(0, 3)
      .map((tile) => tile.dataset.testid)
  ).toEqual(['p49:screen', 'p50:camera', 'p48:camera']);
  const audio = [...container.querySelectorAll('audio[data-stage-audio]')];
  expect(audio).toHaveLength(51);
  const share = screen.getByTestId('p49:screen');
  fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
  expect(screen.getByTestId('p49:screen')).toBe(share);
  expect(screen.getByText('Page 2 of 7')).toBeDefined();
  expect(screen.queryByTestId('p50:camera')).toBeNull();
  expect([...container.querySelectorAll('audio[data-stage-audio]')]).toEqual(
    audio
  );
  expect(setStageVideoWindow).toHaveBeenLastCalledWith(
    expect.arrayContaining(['p50']),
    undefined
  );
});

it('resizes and resets the shared-screen split without replacing its tile', () => {
  const participant = {
    userId: 'presenter',
    displayName: 'Presenter',
    media: { audioEnabled: false, videoEnabled: false, screenEnabled: true },
  };
  const room = {
    remoteMedia: {},
    state: {
      ...INITIAL_CALL_STATE,
      participants: { presenter: participant },
    },
  } as unknown as MeetRoomController;
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <CallStage
        room={room}
        layout="spotlight"
        focus={null}
        onFocus={vi.fn()}
        onChat={vi.fn()}
      />
    </NextIntlClientProvider>
  );
  const tile = screen.getByTestId('presenter:screen');
  const separator = screen.getByRole('separator', {
    name: 'Resize spotlight and filmstrip',
  });
  expect(tile.className).toContain('col-span-full');
  expect(screen.getByTestId('presenter:camera').className).toContain(
    'row-start-3'
  );
  expect(separator.getAttribute('aria-orientation')).toBe('horizontal');
  fireEvent.keyDown(separator, { key: 'ArrowUp' });
  expect(separator.getAttribute('aria-valuenow')).toBe('73');
  fireEvent.doubleClick(separator);
  expect(separator.getAttribute('aria-valuenow')).toBe('78');
  expect(screen.getByTestId('presenter:screen')).toBe(tile);
});

it('shows the local share while the room presence update is still in flight', () => {
  const self = {
    userId: 'presenter',
    displayName: 'Presenter',
    media: { audioEnabled: false, videoEnabled: true, screenEnabled: false },
  };
  const room = {
    remoteMedia: {},
    screenStream: {},
    state: {
      ...INITIAL_CALL_STATE,
      selfUserId: self.userId,
      participants: { presenter: self },
    },
  } as unknown as MeetRoomController;
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <CallStage
        room={room}
        layout="auto"
        focus={null}
        onFocus={vi.fn()}
        onChat={vi.fn()}
        hideSelfCamera
      />
    </NextIntlClientProvider>
  );
  expect(screen.getByTestId('presenter:screen').className).toContain(
    'col-span-full'
  );
  expect(screen.queryByTestId('presenter:camera')).toBeNull();
});

const sharingRoom = () =>
  ({
    remoteMedia: {},
    state: {
      ...INITIAL_CALL_STATE,
      participants: {
        presenter: {
          userId: 'presenter',
          displayName: 'Presenter',
          media: {
            audioEnabled: false,
            videoEnabled: true,
            screenEnabled: true,
          },
        },
        peer: {
          userId: 'peer',
          displayName: 'Peer',
          media: {
            audioEnabled: false,
            videoEnabled: true,
            screenEnabled: false,
          },
        },
      },
    },
  }) as unknown as MeetRoomController;

it.each(['auto', 'grid'] as const)(
  'opens a screen share beside the people rail by default (%s layout)',
  (layout) => {
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <CallStage
          room={sharingRoom()}
          layout={layout}
          focus={null}
          onFocus={vi.fn()}
          onChat={vi.fn()}
        />
      </NextIntlClientProvider>
    );
    expect(screen.getByTestId('presenter:screen').className).toContain(
      'col-start-1'
    );
    expect(screen.getByTestId('peer:camera').className).toContain(
      'col-start-3'
    );
    expect(
      screen
        .getByRole('separator', { name: 'Resize spotlight and filmstrip' })
        .getAttribute('aria-orientation')
    ).toBe('vertical');
  }
);

it('shows no people count row above the stage', () => {
  for (const layout of ['auto', 'sidebar', 'spotlight'] as const) {
    const { container } = render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <CallStage
          room={sharingRoom()}
          layout={layout}
          focus="presenter:camera"
          onFocus={vi.fn()}
          onChat={vi.fn()}
        />
      </NextIntlClientProvider>
    );
    expect(screen.getByTestId('peer:camera')).toBeDefined();
    expect(
      container.querySelector('[data-slot="stage-people-bar"]')
    ).toBeNull();
    // Only the share's own people column carries the count and hide toggle.
    const header = container.querySelector('[data-slot="people-rail-header"]');
    if (header) expect(header.className).toContain('col-start-3');
    cleanup();
  }
});

it('renders Mira as a first-class participant tile in CallStage when room voice is active', () => {
  const room = {
    remoteMedia: {},
    media: { audioEnabled: true },
    state: {
      ...INITIAL_CALL_STATE,
      selfUserId: 'host',
      miraVoice: {
        id: 'voice-1',
        expiresAt: 2_000_000_000_000,
        mode: 'addressed' as const,
        muted: false,
        speaking: true,
      },
      miraVoiceCaptions: [
        { sessionId: 'voice-1', text: 'Hello from Mira', at: 1 },
      ],
      participants: {
        host: {
          userId: 'host',
          displayName: 'Host',
          media: {
            audioEnabled: true,
            videoEnabled: false,
            screenEnabled: false,
          },
        },
      },
    },
  } as unknown as MeetRoomController;
  const onFocus = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <CallStage
        room={room}
        layout="auto"
        focus={null}
        onFocus={onFocus}
        onChat={vi.fn()}
      />
    </NextIntlClientProvider>
  );
  expect(screen.getByTestId('host:camera')).toBeDefined();
  const miraTile = screen.getByTestId('participant-mira');
  expect(miraTile.getAttribute('data-mira-state')).toBe('speaking');
  expect(miraTile.textContent).not.toContain('Hello from Mira');
  // The stage leaves room for the caption strip below Mira's controls.
  expect(miraTile.closest('.pb-12')).not.toBeNull();
  fireEvent.click(
    screen.getByRole('button', { name: messages.meet.live.pin_mira })
  );
  expect(onFocus).toHaveBeenCalledWith('mira');
});
