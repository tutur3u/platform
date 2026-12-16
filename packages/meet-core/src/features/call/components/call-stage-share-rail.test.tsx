// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { createCallAudio } from '../lib/call-audio';
import { INITIAL_CALL_STATE } from '../lib/call-state';
import type { MeetRoomController } from '../lib/room-controller';
import { StageFullscreenContext } from '../stage-layout/stage-fullscreen-context';
import { CallStage, type CallLayout } from './call-stage';
import { CallAudio } from './stage-audio';
import {
  PeopleRailHeaderSlot,
  PeopleRailHeaderSlotProvider,
} from './people-rail-controls';

vi.mock('./participant-tile', () => ({
  ParticipantTile: ({
    focusKey,
    className,
    playbackBlocked,
  }: {
    focusKey: string;
    className: string;
    playbackBlocked?: boolean;
  }) => (
    <div
      data-testid={focusKey}
      data-blocked={String(!!playbackBlocked)}
      className={className}
    />
  ),
}));

afterEach(cleanup);

const stage = messages.meet.call.stage_layout;
const hidden = /(^|\s)hidden(\s|$)/;

type Options = {
  layout?: CallLayout;
  activityRail?: boolean;
  peerSharing?: boolean;
  peerAudio?: boolean;
};

const room = (sharing: boolean, { peerSharing, peerAudio }: Options) =>
  ({
    remoteMedia: peerAudio
      ? {
          peer: {
            audio: Object.assign(new EventTarget(), {
              kind: 'audio',
            }) as MediaStreamTrack,
          },
        }
      : {},
    state: {
      ...INITIAL_CALL_STATE,
      participants: {
        presenter: {
          userId: 'presenter',
          displayName: 'QA Presenter',
          media: {
            audioEnabled: false,
            videoEnabled: true,
            screenEnabled: sharing,
          },
        },
        peer: {
          userId: 'peer',
          displayName: 'QA Peer',
          media: {
            audioEnabled: false,
            videoEnabled: true,
            screenEnabled: !!peerSharing,
          },
        },
      },
    },
  }) as unknown as MeetRoomController;

const view = (sharing: boolean, options: Options = {}) => (
  <NextIntlClientProvider locale="en" messages={messages}>
    <CallStage
      room={room(sharing, options)}
      layout={options.layout ?? 'auto'}
      activityRail={options.activityRail}
      focus={null}
      onFocus={vi.fn()}
      onChat={vi.fn()}
    />
  </NextIntlClientProvider>
);

it('hides and shows the people column beside a screen share', () => {
  const { container, rerender } = render(view(true));
  const header = container.querySelector('[data-slot="people-rail-header"]');
  expect(header?.className).toContain('col-start-3');
  expect(header?.textContent).toContain('2 people');
  expect(container.querySelector('[data-slot="stage-people-bar"]')).toBeNull();
  expect(screen.getByTestId('peer:camera').className).not.toMatch(hidden);

  fireEvent.click(screen.getByRole('button', { name: stage.people_hide }));
  expect(screen.getByTestId('peer:camera').className).toMatch(hidden);
  expect(screen.getByTestId('presenter:screen').className).not.toMatch(hidden);
  expect(
    screen.queryByRole('separator', { name: 'Resize spotlight and filmstrip' })
  ).toBeNull();
  expect(
    container.querySelector('[data-slot="people-rail-header"]')
  ).toBeNull();

  // The choice holds while the same share stays on stage.
  rerender(view(true));
  expect(screen.getByTestId('peer:camera').className).toMatch(hidden);

  fireEvent.click(screen.getByRole('button', { name: 'Show people (2)' }));
  expect(screen.getByTestId('peer:camera').className).not.toMatch(hidden);
  expect(
    screen.getByRole('separator', { name: 'Resize spotlight and filmstrip' })
  ).toBeDefined();
});

it('returns to the shown column once the share ends', () => {
  const { rerender } = render(view(true));
  fireEvent.click(screen.getByRole('button', { name: stage.people_hide }));
  rerender(view(false));
  expect(screen.queryByRole('button', { name: 'Show people (2)' })).toBeNull();
  rerender(view(true));
  expect(screen.getByTestId('peer:camera').className).not.toMatch(hidden);
  expect(screen.getByRole('button', { name: stage.people_hide })).toBeDefined();
});

it('leaves the toggle to other layouts and the activity rail', () => {
  render(view(true, { layout: 'spotlight' }));
  expect(screen.queryByRole('button', { name: stage.people_hide })).toBeNull();
  cleanup();
  // Beside open activities the activity layout owns the column toggle.
  render(view(true, { activityRail: true }));
  expect(screen.queryByRole('button', { name: stage.people_hide })).toBeNull();
});

it('forgets the choice once that share leaves the stage, even with another share on', () => {
  const both = (presenter: boolean) => view(presenter, { peerSharing: true });
  const { rerender } = render(view(true));
  fireEvent.click(screen.getByRole('button', { name: stage.people_hide }));
  // A second share starts while the hidden one stays on stage.
  rerender(both(true));
  expect(screen.getByTestId('peer:camera').className).toMatch(hidden);
  // The hidden share ends, so the other share takes the stage, shown.
  rerender(both(false));
  expect(screen.getByRole('button', { name: stage.people_hide })).toBeDefined();
  // The same person sharing again starts with the column shown.
  rerender(both(true));
  expect(screen.getByTestId('presenter:screen').className).not.toMatch(hidden);
  expect(screen.getByTestId('peer:camera').className).not.toMatch(hidden);
  expect(screen.getByRole('button', { name: stage.people_hide })).toBeDefined();
});

it('moves focus between Hide and Show so the keyboard never loses its place', () => {
  render(view(true));
  fireEvent.click(screen.getByRole('button', { name: stage.people_hide }));
  expect(document.activeElement).toBe(
    screen.getByRole('button', { name: 'Show people (2)' })
  );
  fireEvent.click(screen.getByRole('button', { name: 'Show people (2)' }));
  expect(document.activeElement).toBe(
    screen.getByRole('button', { name: stage.people_hide })
  );
});

it('hands focus over once, so a later remount of the column header leaves focus alone', () => {
  const { rerender } = render(view(true));
  fireEvent.click(screen.getByRole('button', { name: stage.people_hide }));
  fireEvent.click(screen.getByRole('button', { name: 'Show people (2)' }));
  // Another layout unmounts the header while the same share stays on stage.
  rerender(view(true, { layout: 'spotlight' }));
  const elsewhere = document.createElement('button');
  document.body.append(elsewhere);
  try {
    elsewhere.focus();
    rerender(view(true));
    expect(
      screen.getByRole('button', { name: stage.people_hide })
    ).toBeDefined();
    expect(document.activeElement).toBe(elsewhere);
  } finally {
    elsewhere.remove();
  }
});

it('hands focus to Show once, so a later remount of the restore leaves focus alone', () => {
  const { rerender } = render(view(true));
  fireEvent.click(screen.getByRole('button', { name: stage.people_hide }));
  // Another layout unmounts Show while the same share stays hidden on stage.
  rerender(view(true, { layout: 'spotlight' }));
  const elsewhere = document.createElement('button');
  document.body.append(elsewhere);
  try {
    elsewhere.focus();
    rerender(view(true));
    expect(
      screen.getByRole('button', { name: 'Show people (2)' })
    ).toBeDefined();
    expect(document.activeElement).toBe(elsewhere);
  } finally {
    elsewhere.remove();
  }
});

it('keeps Show beside the stage while the stage is fullscreen', () => {
  // A desktop viewport, where Show moves into the call header.
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('min-width: 1024px'),
    addEventListener() {},
    removeEventListener() {},
  }));
  const shell = (fullscreen: boolean) => (
    <PeopleRailHeaderSlotProvider>
      <header data-testid="call-header">
        <PeopleRailHeaderSlot />
      </header>
      <StageFullscreenContext.Provider value={fullscreen}>
        {view(true)}
      </StageFullscreenContext.Provider>
    </PeopleRailHeaderSlotProvider>
  );
  try {
    const { rerender } = render(shell(false));
    fireEvent.click(screen.getByRole('button', { name: stage.people_hide }));
    const header = screen.getByTestId('call-header');
    const show = () => screen.getByRole('button', { name: 'Show people (2)' });
    expect(header.contains(show())).toBe(true);
    // Fullscreen hides the call header, so Show stays on the stage.
    rerender(shell(true));
    expect(header.contains(show())).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('keeps one call-level element per person while the rail folds, and routes its retry', async () => {
  const play = vi
    .spyOn(HTMLMediaElement.prototype, 'play')
    .mockRejectedValue(
      Object.assign(new Error('blocked'), { name: 'NotAllowedError' })
    );
  vi.stubGlobal(
    'MediaStream',
    class {
      constructor(private readonly tracks: MediaStreamTrack[]) {}
      getTracks() {
        return this.tracks;
      }
    }
  );
  try {
    const audio = { store: createCallAudio(), suppressed: false };
    const current = room(true, { peerAudio: true });
    const { container } = render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <CallAudio remoteMedia={current.remoteMedia} audio={audio} />
        <CallStage
          room={current}
          audio={audio}
          layout="auto"
          focus={null}
          onFocus={vi.fn()}
          onChat={vi.fn()}
        />
      </NextIntlClientProvider>
    );
    const elements = () => [
      ...container.querySelectorAll('audio[data-stage-audio]'),
    ];
    const peerAudio = elements();
    const resume = () =>
      screen.queryByRole('button', { name: messages.meet.call.resume_audio });
    // One element for the person, whichever way the stage shows them.
    expect(peerAudio).toHaveLength(1);
    // The browser blocks playback; the shown tile offers its own retry.
    await screen.findByTestId('peer:camera');
    expect(screen.getByTestId('peer:camera').dataset.blocked).toBe('true');
    expect(resume()).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: stage.people_hide }));
    expect(elements()).toEqual(peerAudio);
    // A folded rail has no chip, so the stage offers Resume audio.
    const before = play.mock.calls.length;
    fireEvent.click(resume() as HTMLElement);
    expect(play.mock.calls.length).toBeGreaterThan(before);

    fireEvent.click(screen.getByRole('button', { name: 'Show people (2)' }));
    expect(elements()).toEqual(peerAudio);
    expect(resume()).toBeNull();
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
