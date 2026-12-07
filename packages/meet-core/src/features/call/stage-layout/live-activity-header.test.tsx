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
import { LiveActivityHeader } from './live-activity-header';

const a = messages.meet.call.activities;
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
const participants = {
  [HOST]: person(HOST, { role: 'host', activeActivityId: 'tool:polls' }),
  [MEMBER]: person(MEMBER),
};

function mount(
  self: string,
  activityId = 'tool:polls',
  startedBy: string = HOST
) {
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
          live: [{ id: 'tool:polls', startedBy, startedAt: 1 }],
          grant: {},
        },
        selfUserId: self,
        role: participants[self]?.role,
        classRole: 'participant',
        participants,
        settings: {},
      },
    })
  );
  const onBack = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <LiveActivityHeader
        activityId={activityId}
        title="Polls"
        onBack={onBack}
      />
    </NextIntlClientProvider>
  );
  return { actions, onBack };
}

afterEach(() => {
  act(() => syncLiveActivities(null));
  cleanup();
});

it('renders nothing for an activity that is not live', () => {
  mount(HOST, 'tool:quiz');
  expect(screen.queryByText(a.live)).toBeNull();
});

it('shows a participant Live, who is here and Back to call only', () => {
  const { onBack } = mount(MEMBER);
  expect(screen.getByText(a.live)).toBeTruthy();
  expect(screen.getByText('1 of 2 here')).toBeTruthy();
  expect(screen.queryByRole('button', { name: a.invite_again })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: a.back }));
  expect(onBack).toHaveBeenCalledOnce();
});

it('asks the host before closing for everyone', async () => {
  const { actions } = mount(HOST);
  fireEvent.click(screen.getByRole('button', { name: a.invite_again }));
  expect(actions.inviteLiveActivity).toHaveBeenCalledWith('tool:polls');
  fireEvent.pointerDown(
    screen.getByRole('button', { name: 'More options for Polls' }),
    { button: 0, ctrlKey: false }
  );
  fireEvent.click(
    await screen.findByRole('menuitem', { name: a.close_for_everyone })
  );
  expect(actions.closeLiveActivity).not.toHaveBeenCalled();
  const dialog = await screen.findByRole('dialog');
  expect(dialog.textContent).toContain(a.close_confirm_body);
  fireEvent.click(screen.getByRole('button', { name: a.close_for_everyone }));
  await waitFor(() =>
    expect(actions.closeLiveActivity).toHaveBeenCalledWith('tool:polls')
  );
});

it('returns a granted starter to the call after they close for everyone', async () => {
  const { actions, onBack } = mount(MEMBER, 'tool:polls', MEMBER);
  fireEvent.pointerDown(
    screen.getByRole('button', { name: 'More options for Polls' }),
    { button: 0, ctrlKey: false }
  );
  fireEvent.click(
    await screen.findByRole('menuitem', { name: a.close_for_everyone })
  );
  fireEvent.click(screen.getByRole('button', { name: a.close_for_everyone }));
  await waitFor(() =>
    expect(actions.closeLiveActivity).toHaveBeenCalledWith('tool:polls')
  );
  await waitFor(() => expect(onBack).toHaveBeenCalledOnce());
});

it('keeps a starter in the pane when the room declines the close', async () => {
  const { actions, onBack } = mount(MEMBER, 'tool:polls', MEMBER);
  actions.closeLiveActivity.mockImplementation(() =>
    Promise.reject(new Error('cooldown'))
  );
  fireEvent.pointerDown(
    screen.getByRole('button', { name: 'More options for Polls' }),
    { button: 0, ctrlKey: false }
  );
  fireEvent.click(
    await screen.findByRole('menuitem', { name: a.close_for_everyone })
  );
  fireEvent.click(screen.getByRole('button', { name: a.close_for_everyone }));
  await waitFor(() => expect(actions.closeLiveActivity).toHaveBeenCalled());
  expect(onBack).not.toHaveBeenCalled();
});
