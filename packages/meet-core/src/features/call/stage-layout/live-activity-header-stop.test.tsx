// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { MeetRealtimePresence } from '@tuturuuu/realtime/meet';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { syncLiveActivities } from '../hooks/use-live-activities';
import {
  ActivityStopProvider,
  ActivityStopScope,
  useActivityStop,
} from './activity-stop';
import { LiveActivityHeader } from './live-activity-header';

const a = messages.meet.call.activities;
const stopLabel = messages.meet.call.stage_layout.stop_and_close_for_everyone;
const HOST = '00000000-0000-4000-8000-000000000001';
const MEMBER = '00000000-0000-4000-8000-000000000002';
const person = (
  userId: string,
  extra: Partial<MeetRealtimePresence> = {}
): MeetRealtimePresence => ({
  userId,
  displayName: userId,
  joinedAt: '2026-12-07T00:00:00.000Z',
  lastSeenAt: '2026-12-07T00:00:00.000Z',
  media: { audioEnabled: false, videoEnabled: false, screenEnabled: false },
  role: 'speaker',
  ...extra,
});

function Running({
  running,
  stop,
}: {
  running: boolean;
  stop: () => Promise<unknown>;
}) {
  useActivityStop(running, stop);
  return null;
}

function mount({
  self,
  running,
  hostClose,
}: {
  self: string;
  running: boolean;
  hostClose: boolean;
}) {
  const stop = vi.fn(() => Promise.resolve());
  const closeForEveryone = vi.fn(() => Promise.resolve(true));
  act(() =>
    syncLiveActivities({
      actions: {
        startLiveActivity: vi.fn(() => Promise.resolve()),
        closeLiveActivity: vi.fn(() => Promise.resolve()),
        inviteLiveActivity: vi.fn(() => Promise.resolve()),
        setActivityStartGrant: vi.fn(() => Promise.resolve()),
      },
      view: {
        settingsFeatures: ['liveActivities'],
        roomActivities: {
          live: [{ id: 'tool:polls', startedBy: self, startedAt: 1 }],
          grant: {},
        },
        selfUserId: self,
        role: self === HOST ? 'host' : 'speaker',
        classRole: 'participant',
        participants: {
          [HOST]: person(HOST, { role: 'host' }),
          [MEMBER]: person(MEMBER),
        },
        settings: {},
      },
    })
  );
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <ActivityStopProvider onCloseForEveryone={closeForEveryone}>
        <ActivityStopScope activityId="tool:polls">
          <Running running={running} stop={stop} />
        </ActivityStopScope>
        <LiveActivityHeader
          activityId="tool:polls"
          title="Polls"
          onBack={() => {}}
          onCloseForEveryone={hostClose ? closeForEveryone : undefined}
        />
      </ActivityStopProvider>
    </NextIntlClientProvider>
  );
  fireEvent.pointerDown(
    screen.getByRole('button', { name: 'More options for Polls' }),
    { button: 0, ctrlKey: false }
  );
  return { stop, closeForEveryone };
}

afterEach(() => {
  act(() => syncLiveActivities(null));
  cleanup();
});

it('lets a host stop a running poll and then close it for everyone', async () => {
  const { stop, closeForEveryone } = mount({
    self: HOST,
    running: true,
    hostClose: true,
  });
  fireEvent.click(await screen.findByRole('menuitem', { name: stopLabel }));
  await waitFor(() =>
    expect(closeForEveryone).toHaveBeenCalledWith('tool:polls')
  );
  expect(stop).toHaveBeenCalledOnce();
  expect(stop.mock.invocationCallOrder[0]).toBeLessThan(
    closeForEveryone.mock.invocationCallOrder[0] ?? 0
  );
});

it('offers no stop while nothing runs, and keeps the one confirmed close', async () => {
  mount({ self: HOST, running: false, hostClose: true });
  expect(
    await screen.findByRole('menuitem', { name: a.close_for_everyone })
  ).toBeTruthy();
  expect(screen.queryByRole('menuitem', { name: stopLabel })).toBeNull();
});

it('offers a starter who is not a host no stop', async () => {
  mount({ self: MEMBER, running: true, hostClose: false });
  expect(
    await screen.findByRole('menuitem', { name: a.close_for_everyone })
  ).toBeTruthy();
  expect(screen.queryByRole('menuitem', { name: stopLabel })).toBeNull();
});
