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
import { NuqsTestingAdapter } from 'nuqs/adapters/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { syncLiveActivities } from '../hooks/use-live-activities';
import type { LiveActivitiesView } from '../lib/live-activities-state';
import type { MeetToolDefinition } from '../tools/registry';
import { ActivitiesMenu } from './activities-menu';

const a = messages.meet.call.activities;
const icon = () => null;
const tool = (id: string, label: string): MeetToolDefinition => ({
  id,
  label,
  icon,
  Panel: () => null,
});
const HOST = '00000000-0000-4000-8000-000000000001';
const MEMBER = '00000000-0000-4000-8000-000000000002';
const GUEST = '00000000-0000-4000-8000-000000000003';
const person = (
  userId: string,
  displayName: string,
  extra: Partial<MeetRealtimePresence> = {}
): MeetRealtimePresence => ({
  userId,
  displayName,
  joinedAt: '2026-12-07T00:00:00.000Z',
  lastSeenAt: '2026-12-07T00:00:00.000Z',
  media: { audioEnabled: false, videoEnabled: false, screenEnabled: false },
  role: 'speaker',
  ...extra,
});
const participants = {
  [HOST]: person(HOST, 'Hana', { role: 'host' }),
  [MEMBER]: person(MEMBER, 'Minh'),
  [GUEST]: person(GUEST, 'Gwen', { guest: true }),
};
const pollsLive = [{ id: 'tool:polls', startedBy: HOST, startedAt: 1 }];

const actions = () => ({
  startLiveActivity: vi.fn(() => Promise.resolve()),
  closeLiveActivity: vi.fn(() => Promise.resolve()),
  inviteLiveActivity: vi.fn(() => Promise.resolve()),
  setActivityStartGrant: vi.fn(() => Promise.resolve()),
});

function publish(
  self: string,
  extra: Partial<LiveActivitiesView> = {},
  bound = actions()
) {
  act(() =>
    syncLiveActivities({
      actions: bound,
      view: {
        settingsFeatures: ['liveActivities'],
        roomActivities: { live: pollsLive, grant: {} },
        selfUserId: self,
        role: participants[self]?.role,
        classRole: 'participant',
        participants,
        settings: {},
        ...extra,
      },
    })
  );
  return bound;
}

beforeEach(() => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  );
});
afterEach(() => {
  act(() => syncLiveActivities(null));
  cleanup();
  vi.unstubAllGlobals();
});

function openMenu(onTool = vi.fn()) {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <NuqsTestingAdapter>
        <ActivitiesMenu
          tools={[tool('polls', 'Polls'), tool('live-qa', 'Q&A')]}
          openToolIds={[]}
          onTool={onTool}
        />
      </NuqsTestingAdapter>
    </NextIntlClientProvider>
  );
  fireEvent.click(screen.getByRole('button', { name: /^Activities/ }));
  return onTool;
}

it('keeps the activities UI rooms had before without the feature', () => {
  openMenu();
  expect(screen.queryByText(a.live_section)).toBeNull();
  expect(screen.queryByText(a.start_for_everyone)).toBeNull();
  expect(screen.getByText(a.start_section)).toBeTruthy();
});

it('shows the live count on the Activities tile, with no other chrome', () => {
  publish(MEMBER);
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <NuqsTestingAdapter>
        <ActivitiesMenu
          tools={[tool('polls', 'Polls')]}
          openToolIds={[]}
          onTool={vi.fn()}
        />
      </NuqsTestingAdapter>
    </NextIntlClientProvider>
  );
  expect(
    screen.getByRole('button', { name: `${a.button}, 1 open` })
  ).toBeTruthy();
});

it('lets the host start for everyone and set who else may', async () => {
  const bound = publish(HOST, { classRole: 'host' });
  const onTool = openMenu();
  expect(screen.getByText(a.live_section)).toBeTruthy();
  expect(
    screen.getByRole('button', { name: `Who can start Q&A for everyone` })
  ).toBeTruthy();
  fireEvent.click(
    screen.getByRole('button', { name: 'Start Q&A for everyone' })
  );
  expect(bound.startLiveActivity).toHaveBeenCalledWith('tool:live-qa');
  await waitFor(() => expect(onTool).toHaveBeenCalledWith('live-qa'));
});

it('gives an ungranted participant Open only, and Join for what is live', () => {
  publish(MEMBER);
  openMenu();
  expect(screen.queryByRole('button', { name: /for everyone$/ })).toBeNull();
  expect(screen.queryByRole('button', { name: /^Who can start/ })).toBeNull();
  expect(screen.getByRole('button', { name: 'Open Polls' }).textContent).toBe(
    a.join
  );
  expect(
    (screen.getByRole('button', { name: 'Open Q&A' }) as HTMLButtonElement)
      .disabled
  ).toBe(false);
});

it('lets a granted participant start that activity only, without the grant', () => {
  publish(MEMBER, {
    roomActivities: {
      live: pollsLive,
      grant: { 'tool:live-qa': { all: false, userIds: [MEMBER] } },
    },
  });
  openMenu();
  expect(
    screen.getByRole('button', { name: 'Start Q&A for everyone' })
  ).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Who can start/ })).toBeNull();
});

it('never lets a guest start, even under All', () => {
  publish(GUEST, {
    roomActivities: {
      live: pollsLive,
      grant: { 'tool:live-qa': { all: true, userIds: [] } },
    },
  });
  openMenu();
  expect(screen.queryByRole('button', { name: /for everyone$/ })).toBeNull();
});

it('locks opening just for me when the room turns it off, not what is live', () => {
  publish(MEMBER, { settings: { personalActivities: false } });
  openMenu();
  expect(
    (screen.getByRole('button', { name: 'Open Q&A' }) as HTMLButtonElement)
      .disabled
  ).toBe(true);
  expect(
    (screen.getByRole('button', { name: 'Open Polls' }) as HTMLButtonElement)
      .disabled
  ).toBe(false);
});

it('keeps a declined activity listed until Close for everyone drops it', () => {
  const bound = publish(MEMBER);
  const onTool = openMenu();
  // Declining an invite changes nothing in the room: the entry stays.
  expect(screen.getByText(a.live_section)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Open Polls' }));
  expect(onTool).toHaveBeenCalledWith('polls');
  publish(MEMBER, { roomActivities: { live: [], grant: {} } }, bound);
  fireEvent.click(screen.getByRole('button', { name: /^Activities/ }));
  expect(screen.queryByText(a.live_section)).toBeNull();
});
