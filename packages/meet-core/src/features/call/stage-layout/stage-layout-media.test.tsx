// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import type { MeetRealtimePresence } from '@tuturuuu/realtime/meet';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import viMessages from '../../../../../../apps/meet/messages/vi.json';
import { useState } from 'react';
import { type CallLayout, CallStage } from '../components/call-stage';
import { CallAudio } from '../components/stage-audio';
import { createCallAudio } from '../lib/call-audio';
import {
  PeopleRailHeaderSlot,
  PeopleRailHeaderSlotProvider,
} from '../components/people-rail-controls';
import type { MeetRoomController } from '../lib/room-controller';
import { StageLayoutView } from './stage-layout-view';
import { useActivityPresentation } from './use-activity-presentation';
import { useStageLayout } from './use-stage-layout';

vi.mock('../components/media-receiving-status', () => ({
  useStreamReadiness: () => ({}),
  MediaReceivingStatus: () => null,
}));
vi.mock('../lib/media-playback', () => ({
  attachMediaPlayback: () => () => undefined,
}));
vi.mock('../lib/video-presentation', () => ({
  observeVideoPresentation: () => undefined,
}));

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    }
  );
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

function room() {
  const track = { kind: 'audio', enabled: true };
  class Stream {
    constructor(private tracks = [track]) {}
    getTracks() {
      return this.tracks;
    }
    getAudioTracks() {
      return this.tracks.filter((t) => t.kind === 'audio');
    }
    getVideoTracks() {
      return this.tracks.filter((t) => t.kind === 'video');
    }
  }
  vi.stubGlobal('MediaStream', Stream);
  const participant = {
    userId: 'peer',
    displayName: 'Peer',
    media: { audioEnabled: true, videoEnabled: true, screenEnabled: false },
  } as MeetRealtimePresence;
  return {
    state: {
      participants: { peer: participant },
      selfUserId: 'self',
      settings: { transport: 'media' },
      stage: { raisedHandUserIds: [] },
    },
    remoteMedia: { peer: { audio: track } },
    localStream: null,
    screenStream: null,
  } as unknown as MeetRoomController;
}

let controller: ReturnType<typeof useStageLayout>;
function Harness({
  media,
  layout,
  focus = null,
  activityUx = false,
}: {
  media: MeetRoomController;
  layout: CallLayout;
  focus?: string | null;
  activityUx?: boolean;
}) {
  controller = useStageLayout({
    accountId: 'u',
    meetingId: 'm',
    isAvailable: () => true,
    tier: 'desktop',
  });
  const hasActivities = controller.openIds.length > 0;
  const presentation = useActivityPresentation(hasActivities, []);
  const [audio] = useState(() => ({
    store: createCallAudio(),
    suppressed: false,
  }));
  return (
    <div style={{ width: 1200, height: 800 }}>
      <CallAudio remoteMedia={media.remoteMedia} audio={audio} />
      <StageLayoutView
        controller={controller}
        peopleCount={2}
        presentation={activityUx ? presentation : undefined}
        activities={controller.openIds.map((id) => ({
          id,
          title: id,
          icon: () => null,
          content: <section aria-label={id}>Content</section>,
        }))}
        stage={
          <CallStage
            room={media}
            audio={audio}
            layout={layout}
            activityRail={activityUx && hasActivities}
            compact={hasActivities}
            focus={focus}
            onFocus={vi.fn()}
            onChat={vi.fn()}
          />
        }
      />
    </div>
  );
}
const view = (
  media: MeetRoomController,
  layout: CallLayout,
  focus?: string | null
) => (
  <NextIntlClientProvider locale="en" messages={messages}>
    <Harness media={media} layout={layout} focus={focus} />
  </NextIntlClientProvider>
);

it.each(['auto', 'grid', 'spotlight', 'sidebar'] as CallLayout[])(
  'keeps actual media mounted with activities open, collapsed and closed in %s',
  (layout) => {
    const media = room();
    const { container } = render(view(media, layout));
    const tile = screen.getByTestId('participant-peer-camera');
    const feed = '[data-stage-audio="peer:camera"]';
    expect(tile.querySelector('audio')).toBeNull();
    const audio = container.querySelector<HTMLAudioElement>(feed);
    const video = tile.querySelector('video');
    fireEvent.click(screen.getByRole('button', { name: 'Mute Peer for me' }));
    expect(audio?.muted).toBe(true);
    const steps: (() => void)[] = [
      () => controller.open('document'),
      () => controller.open('programming'),
      () => controller.setStrip('pill'),
      () => controller.setStrip('row'),
      () => controller.maximize(controller.layout.focusedPaneId),
      () => controller.maximize(null),
      () => controller.close('programming'),
      () => controller.close('document'),
    ];
    for (const step of steps) {
      act(step);
      expect(screen.getByTestId('participant-peer-camera')).toBe(tile);
      expect(tile.querySelector('video')).toBe(video);
      expect(container.querySelector(feed)).toBe(audio);
      expect(container.querySelectorAll('audio')).toHaveLength(1);
      expect(audio?.muted).toBe(true);
      for (let el: Element | null = tile; el; el = el.parentElement)
        expect(el.classList.contains('hidden')).toBe(false);
    }
    expect(controller.openIds).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Unmute Peer for me' }));
    expect(audio?.muted).toBe(false);
  }
);

it('preserves every camera and screen media node while layouts, focus and activities change', () => {
  const media = room();
  media.state.participants.second = {
    userId: 'second',
    displayName: 'Second',
    media: { audioEnabled: true, videoEnabled: true, screenEnabled: true },
  } as MeetRealtimePresence;
  media.remoteMedia.second = {
    audio: { kind: 'audio' } as MediaStreamTrack,
    video: { kind: 'video' } as MediaStreamTrack,
    screen: { kind: 'video' } as MediaStreamTrack,
    screen_audio: { kind: 'audio' } as MediaStreamTrack,
  };
  const { rerender, container } = render(view(media, 'grid'));
  const ids = ['peer-camera', 'second-camera', 'second-screen'];
  const nodes = ids.map((id) => screen.getByTestId(`participant-${id}`));
  const videos = nodes.map((node) => node.querySelector('video'));
  const feeds = ['peer:camera', 'second:camera', 'second:screen'];
  const audio = feeds.map((feed) =>
    container.querySelector<HTMLAudioElement>(`[data-stage-audio="${feed}"]`)
  );
  for (const node of nodes) expect(node.querySelector('audio')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Mute Peer for me' }));
  for (const open of [true, false]) {
    act(() =>
      open ? controller.open('document') : controller.close('document')
    );
    for (const layout of ['auto', 'sidebar', 'spotlight', 'grid'] as const) {
      rerender(view(media, layout, 'second:screen'));
      ids.forEach((id, index) => {
        const node = screen.getByTestId(`participant-${id}`);
        expect(node).toBe(nodes[index]);
        expect(node.querySelector('video')).toBe(videos[index]);
        expect(
          container.querySelector(`[data-stage-audio="${feeds[index]}"]`)
        ).toBe(audio[index]);
      });
      expect(container.querySelectorAll('audio')).toHaveLength(3);
      expect(audio[0]?.muted).toBe(true);
      expect(audio[1]?.muted).toBe(false);
    }
  }
  rerender(view(media, 'spotlight', 'departed:camera'));
  expect(screen.getByTestId('participant-second-screen')).toBe(nodes[2]);
});

it('puts the CallStage camera rail after the activity group in DOM order', () => {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <Harness media={room()} layout="auto" activityUx />
    </NextIntlClientProvider>
  );
  const camera = screen.getByTestId('participant-peer-camera');
  expect(camera.closest('[data-activity-video-rail]')).toBeNull();
  act(() => controller.open('document'));
  const group = screen.getByRole('group', {
    name: messages.meet.call.stage_layout.region,
  });
  const rail = camera.closest('[data-activity-video-rail]');
  expect(rail).toBeTruthy();
  expect(group.nextElementSibling).toBe(rail);
  expect(screen.getByTestId('participant-peer-camera')).toBe(camera);
});

it('widens the people column beside activities and lets each person hide it', () => {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <Harness media={room()} layout="auto" activityUx />
    </NextIntlClientProvider>
  );
  const copy = messages.meet.call.stage_layout;
  expect(screen.queryByRole('button', { name: copy.people_hide })).toBeNull();
  act(() => controller.open('document'));
  const camera = screen.getByTestId('participant-peer-camera');
  const rail = camera.closest<HTMLElement>('[data-activity-video-rail]')!;
  expect(rail.className).toContain('lg:w-60');
  // Corners closer to Zoom and Google Meet: 12px windows, 8px tiles.
  const pane = document.querySelector<HTMLElement>('[data-pane-id]')!;
  expect(pane.className).toContain('rounded-lg');
  expect(pane.className).not.toContain('rounded-2xl');
  expect(rail.querySelector('.rounded-sm.ring-1')).toBeTruthy();
  expect(rail.querySelector('.rounded-2xl')).toBeNull();
  // Beside activities, avatars cap at 40px (2.5rem) and names drop to xs.
  const classes = [...rail.querySelectorAll<HTMLElement>('*')].map(
    (node) => node.getAttribute('class') ?? ''
  );
  expect(
    classes.some((name) =>
      name.includes(
        'in-data-[activity-video-rail]:size-[clamp(min(1.75rem,100cqh),calc(100cqh-0.5rem),2.5rem)]'
      )
    )
  ).toBe(true);
  expect(
    classes.some((name) =>
      name.includes('in-data-[activity-video-rail]:text-xs')
    )
  ).toBe(true);
  expect(rail.getAttribute('aria-hidden')).toBeNull();
  const header = rail.querySelector<HTMLElement>(
    '[data-slot="people-rail-header"]'
  );
  expect(header).toBeTruthy();
  expect(header?.textContent).toContain('2 people');
  const hidePeople = screen.getByRole('button', { name: copy.people_hide });
  // Sits inside the dedicated header row above the tiles, never overlaid.
  expect(header?.contains(hidePeople)).toBe(true);
  expect(hidePeople.className).not.toContain('absolute');
  fireEvent.click(hidePeople);
  expect(rail.getAttribute('aria-hidden')).toBe('true');
  expect(rail.hasAttribute('inert')).toBe(true);
  // The media stays mounted while the column is folded away.
  expect(screen.getByTestId('participant-peer-camera')).toBe(camera);
  const showPeople = screen.getByRole('button', {
    name: /^Show people \(\d+\)$/,
  });
  // In the layout flow, not a stage corner a pinned join QR may use.
  expect(showPeople.className).not.toContain('absolute');
  fireEvent.click(showPeople);
  expect(rail.getAttribute('aria-hidden')).toBeNull();
  expect(screen.getByRole('button', { name: copy.people_hide })).toBeTruthy();
});

it('names the people column controls in both languages', () => {
  const vi_ = viMessages.meet.call.stage_layout;
  expect(vi_.people_column_title).toBe('{count} người');
  expect(vi_.people_hide).toBe('Ẩn người tham gia');
  expect(vi_.people_show).toBe('Hiện người tham gia ({count})');
});

it('moves the collapsed Show people button into the header bar on desktop and keeps it inline on mobile', () => {
  const desktopMedia = (matches: boolean) =>
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('min-width: 1024px') ? matches : false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));

  desktopMedia(true);
  const { unmount } = render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <PeopleRailHeaderSlotProvider>
        <header data-testid="call-header">
          <PeopleRailHeaderSlot />
        </header>
        <div data-testid="stage-body">
          <Harness media={room()} layout="auto" activityUx />
        </div>
      </PeopleRailHeaderSlotProvider>
    </NextIntlClientProvider>
  );
  act(() => controller.open('document'));
  fireEvent.click(
    screen.getByRole('button', {
      name: messages.meet.call.stage_layout.people_hide,
    })
  );
  const desktopButton = screen.getByRole('button', { name: 'Show people (2)' });
  expect(screen.getByTestId('call-header').contains(desktopButton)).toBe(true);
  expect(screen.getByTestId('stage-body').contains(desktopButton)).toBe(false);
  const stageRoot = screen.getByRole('group', {
    name: messages.meet.call.stage_layout.region,
  }).parentElement;
  expect(stageRoot?.className).toContain('lg:gap-0');
  fireEvent.click(desktopButton);
  expect(
    screen.getByRole('button', {
      name: messages.meet.call.stage_layout.people_hide,
    })
  ).toBeTruthy();
  unmount();

  desktopMedia(false);
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <PeopleRailHeaderSlotProvider>
        <header data-testid="call-header">
          <PeopleRailHeaderSlot />
        </header>
        <div data-testid="stage-body">
          <Harness media={room()} layout="auto" activityUx />
        </div>
      </PeopleRailHeaderSlotProvider>
    </NextIntlClientProvider>
  );
  act(() => controller.open('document'));
  fireEvent.click(
    screen.getByRole('button', {
      name: messages.meet.call.stage_layout.people_hide,
    })
  );
  const mobileButton = screen.getByRole('button', { name: 'Show people (2)' });
  expect(screen.getByTestId('call-header').contains(mobileButton)).toBe(false);
  expect(screen.getByTestId('stage-body').contains(mobileButton)).toBe(true);
});
