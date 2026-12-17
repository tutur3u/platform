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
  const view = render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <LiveActivityHeader activityId={activityId} title="Polls" />
    </NextIntlClientProvider>
  );
  return { actions, view };
}

afterEach(() => {
  act(() => syncLiveActivities(null));
  cleanup();
});

it('renders nothing for an activity that is not live', () => {
  const { view } = mount(HOST, 'tool:quiz');
  expect(view.container.textContent).toBe('');
  expect(screen.queryByRole('button')).toBeNull();
});

it('shows a participant no Live pill, head count or controls', () => {
  const { view } = mount(MEMBER);
  expect(screen.queryByText(a.live)).toBeNull();
  expect(screen.queryByText('1 of 2 here')).toBeNull();
  expect(view.container.textContent).toBe('');
  expect(screen.queryByRole('button')).toBeNull();
});

it('gives whoever runs it Send invite again and nothing else', () => {
  const { actions } = mount(HOST);
  expect(screen.queryByText(a.live)).toBeNull();
  expect(screen.queryByText('1 of 2 here')).toBeNull();
  expect(screen.getAllByRole('button')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: a.invite_again }));
  expect(actions.inviteLiveActivity).toHaveBeenCalledWith('tool:polls');
});
