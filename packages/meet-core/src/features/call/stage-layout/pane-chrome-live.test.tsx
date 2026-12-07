// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import type { MeetRealtimePresence } from '@tuturuuu/realtime/meet';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { syncLiveActivities } from '../hooks/use-live-activities';
import { PaneChrome } from './pane-chrome';

const a = messages.meet.call.activities;
const s = messages.meet.call.stage_layout;
const HOST = '00000000-0000-4000-8000-000000000001';
const person: MeetRealtimePresence = {
  userId: HOST,
  displayName: 'Hana',
  joinedAt: '2026-12-07T00:00:00.000Z',
  lastSeenAt: '2026-12-07T00:00:00.000Z',
  media: { audioEnabled: false, videoEnabled: false, screenEnabled: false },
  role: 'host',
};

function publish(live: boolean) {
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
          live: live
            ? [{ id: 'tool:polls', startedBy: HOST, startedAt: 1 }]
            : [],
          grant: {},
        },
        selfUserId: HOST,
        role: 'host',
        classRole: 'participant',
        participants: { [HOST]: person },
        settings: {},
      },
    })
  );
}

function mount() {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <PaneChrome
        pane={{
          kind: 'pane',
          id: 'p1',
          tabs: ['tool:polls'],
          active: 'tool:polls',
        }}
        meta={() => ({ id: 'tool:polls', title: 'Polls', icon: () => null })}
        style={{}}
        focused
        current
        hidden={false}
        maximized={false}
        reorderable={false}
        canMaximize
        onSlot={() => {}}
        onFocus={() => {}}
        onActivate={() => {}}
        onMove={() => {}}
        onMoveTab={() => {}}
        onSwap={() => {}}
        onToggleMaximize={() => {}}
        onClose={() => {}}
        onCloseForEveryone={() => Promise.resolve(true)}
      />
    </NextIntlClientProvider>
  );
}

afterEach(() => {
  act(() => syncLiveActivities(null));
  cleanup();
});

it('offers one confirmed close and one Back to call for a live activity', () => {
  publish(true);
  mount();
  expect(screen.getAllByRole('button', { name: a.back })).toHaveLength(1);
  expect(
    screen.getByRole('button', { name: 'More options for Polls' })
  ).toBeTruthy();
  expect(
    screen.queryByRole('button', { name: s.close.replace('{title}', 'Polls') })
  ).toBeNull();
  expect(
    screen.getByRole('button', { name: s.maximize.replace('{title}', 'Polls') })
  ).toBeTruthy();
});

it('keeps the window close control for an activity that is not live', () => {
  publish(false);
  mount();
  expect(screen.queryByRole('button', { name: a.back })).toBeNull();
  expect(
    screen.getByRole('button', { name: s.close.replace('{title}', 'Polls') })
  ).toBeTruthy();
});
