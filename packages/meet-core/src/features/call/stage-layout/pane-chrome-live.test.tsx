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
import { PaneChrome } from './pane-chrome';

const toastError = vi.hoisted(() => vi.fn());
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: Object.assign(vi.fn(), { error: toastError }),
}));

const a = messages.meet.call.activities;
const s = messages.meet.call.stage_layout;
const closeLabel = s.close.replace('{title}', 'Polls');
const HOST = '00000000-0000-4000-8000-000000000001';
const MEMBER = '00000000-0000-4000-8000-000000000002';
const person = (
  userId: string,
  role: MeetRealtimePresence['role']
): MeetRealtimePresence => ({
  userId,
  displayName: userId,
  joinedAt: '2026-12-07T00:00:00.000Z',
  lastSeenAt: '2026-12-07T00:00:00.000Z',
  media: { audioEnabled: false, videoEnabled: false, screenEnabled: false },
  role,
});

function Running({ stop }: { stop: () => Promise<unknown> }) {
  useActivityStop(true, stop);
  return null;
}

function mount({
  live = true,
  self = HOST,
  startedBy = HOST,
  stageClose = true,
  running = false,
  locked = false,
  solo = false,
}: {
  live?: boolean;
  self?: string;
  startedBy?: string;
  stageClose?: boolean;
  running?: boolean;
  locked?: boolean;
  solo?: boolean;
} = {}) {
  const actions = {
    startLiveActivity: vi.fn(() => Promise.resolve()),
    closeLiveActivity: vi.fn(() => Promise.resolve()),
    inviteLiveActivity: vi.fn(() => Promise.resolve()),
    setActivityStartGrant: vi.fn(() => Promise.resolve()),
  };
  act(() =>
    syncLiveActivities({
      actions,
      view: {
        settingsFeatures: ['liveActivities'],
        roomActivities: {
          live: live ? [{ id: 'tool:polls', startedBy, startedAt: 1 }] : [],
          grant: {},
        },
        selfUserId: self,
        role: self === HOST ? 'host' : 'speaker',
        classRole: 'participant',
        participants: {
          [HOST]: person(HOST, 'host'),
          [MEMBER]: person(MEMBER, 'speaker'),
        },
        settings: {},
      },
    })
  );
  const onClose = vi.fn();
  const onCloseForEveryone = vi.fn(() => Promise.resolve(true));
  const stop = vi.fn(() => Promise.resolve());
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <ActivityStopProvider onCloseForEveryone={onCloseForEveryone}>
        {running && (
          <ActivityStopScope activityId="tool:polls">
            <Running stop={stop} />
          </ActivityStopScope>
        )}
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
          onMinimize={() => {}}
          onClose={onClose}
          onCloseForEveryone={stageClose ? onCloseForEveryone : undefined}
          locked={locked}
          solo={solo}
        />
      </ActivityStopProvider>
    </NextIntlClientProvider>
  );
  return { actions, onClose, onCloseForEveryone, stop };
}

function openCloseMenu() {
  fireEvent.pointerDown(screen.getByRole('button', { name: closeLabel }), {
    button: 0,
    ctrlKey: false,
  });
}

afterEach(() => {
  act(() => syncLiveActivities(null));
  cleanup();
  toastError.mockClear();
});

it('ends a live activity header with the X, with no Live pill, head count, More or Back', () => {
  mount();
  const buttons = screen.getAllByRole('button');
  expect(buttons.at(-1)?.getAttribute('aria-label')).toBe(closeLabel);
  expect(
    screen.queryByRole('button', { name: 'More options for Polls' })
  ).toBeNull();
  expect(screen.queryByRole('button', { name: a.back })).toBeNull();
  expect(screen.queryByText(a.live)).toBeNull();
  expect(screen.queryByText(/of \d+ here/)).toBeNull();
  expect(screen.getByRole('button', { name: a.invite_again })).toBeTruthy();
});

it('closes a live activity for everyone straight from the X menu, with no confirmation', async () => {
  const { onCloseForEveryone, onClose } = mount();
  openCloseMenu();
  expect(
    await screen.findByRole('menuitem', { name: s.close_for_me })
  ).toBeTruthy();
  fireEvent.click(screen.getByRole('menuitem', { name: s.close_for_everyone }));
  await waitFor(() =>
    expect(onCloseForEveryone).toHaveBeenCalledWith('tool:polls')
  );
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
});

it('closes a live activity just for a participant in one tap', () => {
  const { onClose, onCloseForEveryone } = mount({ self: MEMBER });
  fireEvent.click(screen.getByRole('button', { name: closeLabel }));
  expect(onClose).toHaveBeenCalledWith('tool:polls');
  expect(screen.queryByRole('menu')).toBeNull();
  expect(onCloseForEveryone).not.toHaveBeenCalled();
});

it('lets a granted starter close for everyone and returns them to the call', async () => {
  const { actions, onClose } = mount({
    self: MEMBER,
    startedBy: MEMBER,
    stageClose: false,
  });
  openCloseMenu();
  fireEvent.click(
    await screen.findByRole('menuitem', { name: s.close_for_everyone })
  );
  await waitFor(() =>
    expect(actions.closeLiveActivity).toHaveBeenCalledWith('tool:polls')
  );
  await waitFor(() => expect(onClose).toHaveBeenCalledWith('tool:polls'));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('keeps a starter in the pane when the room declines the close', async () => {
  const { actions, onClose } = mount({
    self: MEMBER,
    startedBy: MEMBER,
    stageClose: false,
  });
  actions.closeLiveActivity.mockImplementation(() =>
    Promise.reject(new Error('cooldown'))
  );
  openCloseMenu();
  fireEvent.click(
    await screen.findByRole('menuitem', { name: s.close_for_everyone })
  );
  await waitFor(() =>
    expect(toastError).toHaveBeenCalledWith(
      s.close_failed.replace('{title}', 'Polls')
    )
  );
  expect(actions.closeLiveActivity).toHaveBeenCalledWith('tool:polls');
  expect(onClose).not.toHaveBeenCalled();
});

it('lets a host stop a running poll and then close it for everyone', async () => {
  const { stop, onCloseForEveryone } = mount({ running: true });
  openCloseMenu();
  fireEvent.click(
    await screen.findByRole('menuitem', {
      name: s.stop_and_close_for_everyone,
    })
  );
  await waitFor(() =>
    expect(onCloseForEveryone).toHaveBeenCalledWith('tool:polls')
  );
  expect(stop).toHaveBeenCalledOnce();
  expect(stop.mock.invocationCallOrder[0]).toBeLessThan(
    onCloseForEveryone.mock.invocationCallOrder[0] ?? 0
  );
});

it('offers a starter who is not a host no stop', async () => {
  mount({ self: MEMBER, startedBy: MEMBER, stageClose: false, running: true });
  openCloseMenu();
  expect(
    await screen.findByRole('menuitem', { name: s.close_for_everyone })
  ).toBeTruthy();
  expect(
    screen.queryByRole('menuitem', { name: s.stop_and_close_for_everyone })
  ).toBeNull();
});

it('keeps the window close control for an activity that is not live', () => {
  mount({ live: false });
  expect(screen.getByRole('button', { name: closeLabel })).toBeTruthy();
  expect(screen.queryByRole('button', { name: a.invite_again })).toBeNull();
});

it('keeps Close for everyone for whoever runs it while they follow someone', async () => {
  const { onCloseForEveryone, onClose } = mount({ locked: true });
  openCloseMenu();
  fireEvent.click(
    await screen.findByRole('menuitem', { name: s.close_for_everyone })
  );
  await waitFor(() =>
    expect(onCloseForEveryone).toHaveBeenCalledWith('tool:polls')
  );
  expect(screen.queryByRole('menuitem', { name: s.close_for_me })).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
});

it('gives a following participant no close control', () => {
  mount({ self: MEMBER, locked: true });
  expect(screen.queryByRole('button', { name: closeLabel })).toBeNull();
});

it('closes for everyone in one tap when nobody else is in the room', async () => {
  const { onCloseForEveryone, onClose } = mount({ solo: true });
  fireEvent.click(screen.getByRole('button', { name: closeLabel }));
  await waitFor(() =>
    expect(onCloseForEveryone).toHaveBeenCalledWith('tool:polls')
  );
  expect(screen.queryByRole('menu')).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
});

it('stops what runs and closes in one tap when alone', async () => {
  const { stop, onCloseForEveryone } = mount({ solo: true, running: true });
  fireEvent.click(screen.getByRole('button', { name: closeLabel }));
  await waitFor(() => expect(stop).toHaveBeenCalledOnce());
  await waitFor(() =>
    expect(onCloseForEveryone).toHaveBeenCalledWith('tool:polls')
  );
});
