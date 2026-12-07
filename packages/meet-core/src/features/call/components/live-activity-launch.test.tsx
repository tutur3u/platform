// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import type { MeetRealtimePresence } from '@tuturuuu/realtime/meet';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import {
  syncLiveActivities,
  useLiveActivities,
} from '../hooks/use-live-activities';
import { LiveActivityLaunch } from './live-activity-launch';

const HOST = '00000000-0000-4000-8000-000000000001';
const host: MeetRealtimePresence = {
  userId: HOST,
  displayName: 'Hana',
  joinedAt: '2026-12-07T00:00:00.000Z',
  lastSeenAt: '2026-12-07T00:00:00.000Z',
  media: { audioEnabled: false, videoEnabled: false, screenEnabled: false },
  role: 'host',
};

function Launch({ activityId }: { activityId: string }) {
  const live = useLiveActivities();
  if (!live) return null;
  return (
    <LiveActivityLaunch
      live={live}
      activityId={activityId}
      label="Thing"
      active={false}
      onOpen={() => {}}
    />
  );
}

function mount(activityId: string) {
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
        roomActivities: { live: [], grant: {} },
        selfUserId: HOST,
        role: 'host',
        classRole: 'host',
        participants: { [HOST]: host },
        settings: {},
      },
    })
  );
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <Launch activityId={activityId} />
    </NextIntlClientProvider>
  );
}

afterEach(() => {
  act(() => syncLiveActivities(null));
  cleanup();
});

it.each(['tool:live-qa', 'board', 'document', 'programming'])(
  'offers a host Start for everyone and the grant for %s',
  (id) => {
    mount(id);
    expect(
      screen.getByRole('button', { name: 'Start Thing for everyone' })
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Who can start Thing for everyone' })
    ).toBeTruthy();
  }
);

it.each(['breakouts', 'whiteboard', 'class-timer'])(
  'offers neither for the classroom entry %s, which the room cannot start',
  (id) => {
    mount(id);
    expect(screen.queryByRole('button', { name: /for everyone$/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Who can start/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Open Thing' })).toBeTruthy();
  }
);
