// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { useRef } from 'react';
import { toast } from '@tuturuuu/ui/sonner';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import type { NavigationEvent } from '../components/room-navigation-policy';
import type { MeetRoomController } from '../lib/room-controller';
import { StageLayoutView } from './stage-layout-view';
import { useActivityPresentation } from './use-activity-presentation';
import { useStageLayout } from './use-stage-layout';
import { useStageNavigation } from './use-stage-navigation';

// The real room-navigation hook runs here; only the room it reads is faked.
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), dismiss: vi.fn() }),
}));

const people: Record<
  string,
  { userId: string; displayName: string; followingUserId?: string }
> = {
  leader: { userId: 'leader', displayName: 'Lan' },
  me: { userId: 'me', displayName: 'Minh' },
};
let events: NavigationEvent[] = [];
let canManage = false;
let sharers: readonly string[] = [];
let presenting: ReturnType<typeof useActivityPresentation>;
const requestNavigation = vi.fn();
const closeActivityForEveryone = vi.fn(async () => undefined);
let stage: ReturnType<typeof useStageLayout>;
let nav: ReturnType<typeof useStageNavigation>;
let summoned: string[] = [];
let drawerNow: string | null = null;
const onDrawer = vi.fn();

function Harness() {
  stage = useStageLayout({
    accountId: 'me',
    meetingId: 'm',
    isAvailable: () => true,
    tier: 'desktop',
  });
  const room = useRef({
    state: {},
    requestNavigation,
    closeActivityForEveryone,
  }).current;
  room.state = {
    participants: people,
    selfUserId: 'me',
    navigation: events,
    settings: {},
    role: canManage ? 'host' : 'participant',
    canManageParticipants: canManage,
    error: null,
  };
  presenting = useActivityPresentation(stage.openIds.length > 0, sharers);
  nav = useStageNavigation({
    room: room as unknown as MeetRoomController,
    stage,
    drawer: drawerNow,
    onDrawer,
    onBroughtIn: () => {},
    onSummoned: (id) => summoned.push(id),
    onNavigate: presenting.navigate,
    ready: true,
    access: {
      browse: true,
      account: true,
      tools: true,
      toolIds: ['live-qa', 'polls'],
    },
  });
  return (
    <StageLayoutView
      controller={stage}
      peopleCount={2}
      presentation={presenting}
      stage={<p>People</p>}
      activities={stage.openIds.map((id) => ({
        id,
        title: id === 'document' ? messages.meet.collaboration.document : id,
        icon: () => null,
        content: <p>{id} activity</p>,
      }))}
    />
  );
}

const tree = () => (
  <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
    <Harness />
  </NextIntlClientProvider>
);
const mount = () => render(tree());
const deliver = (
  view: NavigationEvent['view'],
  mode: NavigationEvent['mode'],
  forced = true,
  extra: Partial<NavigationEvent> = {}
) => {
  events = [
    ...events,
    {
      id: `e${events.length + 1}`,
      mode,
      from: 'leader',
      view,
      forced,
      ...extra,
    },
  ];
};

beforeEach(() => {
  events = [];
  canManage = false;
  sharers = [];
  requestNavigation.mockClear();
  closeActivityForEveryone.mockReset();
  closeActivityForEveryone.mockResolvedValue(undefined);
  vi.mocked(toast).mockClear();
  summoned = [];
  drawerNow = null;
  onDrawer.mockClear();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

it('keeps following when a forced Follow from the stage opens nothing', () => {
  const view = mount();
  act(() => {
    stage.open('tool:live-qa');
    stage.open('programming');
  });
  expect(stage.focused).toBe('programming');
  deliver({ surface: 'stage' }, 'follow');
  view.rerender(tree());
  // Following started, and the person is still where they were.
  expect(nav.following?.leaderId).toBe('leader');
  expect(stage.openIds).toEqual(['tool:live-qa', 'programming']);
  expect(stage.focused).toBe('programming');
  // It survives further renders, not only the one that started it.
  view.rerender(tree());
  view.rerender(tree());
  expect(nav.following?.leaderId).toBe('leader');
});

it('follows the leader to an activity after starting from the stage', () => {
  const view = mount();
  act(() => stage.open('programming'));
  deliver({ surface: 'stage' }, 'follow');
  view.rerender(tree());
  deliver({ surface: 'tool', toolId: 'live-qa' }, 'follow.update');
  view.rerender(tree());
  expect(nav.following?.leaderId).toBe('leader');
  expect(stage.focused).toBe('tool:live-qa');
  expect(stage.openIds).toEqual(['programming', 'tool:live-qa']);
  // The tool a host brought them to is theirs for the session.
  expect(summoned).toEqual(['tool:live-qa']);
});

it('keeps the person where the leader is while following', () => {
  const view = mount();
  act(() => {
    stage.open('tool:live-qa');
    stage.open('programming');
  });
  deliver({ surface: 'stage' }, 'follow');
  view.rerender(tree());
  expect(nav.following).not.toBeNull();
  // Their own move waits until they leave follow mode.
  act(() => stage.open('tool:live-qa'));
  view.rerender(tree());
  expect(stage.focused).toBe('programming');
  expect(nav.following).not.toBeNull();
});

const clickToastAction = () => {
  const options = vi.mocked(toast).mock.calls.at(-1)?.[1] as
    | { action?: { onClick: () => void } }
    | undefined;
  act(() => options?.action?.onClick());
};
const summon = (view: NavigationEvent['view'], rerender: () => void) => {
  deliver(view, 'summon');
  rerender();
};

it('goes back from a summon to the stage by closing what was brought in', () => {
  const view = mount();
  summon({ surface: 'tool', toolId: 'live-qa' }, () => view.rerender(tree()));
  expect(stage.openIds).toEqual(['tool:live-qa']);
  clickToastAction();
  expect(stage.openIds).toEqual([]);
});

it('goes back to a classroom board and closes the activity brought in', () => {
  const view = mount();
  act(() => stage.open('whiteboard'));
  summon({ surface: 'tool', toolId: 'live-qa' }, () => view.rerender(tree()));
  expect(stage.focused).toBe('tool:live-qa');
  clickToastAction();
  expect(stage.openIds).toEqual(['whiteboard']);
  expect(stage.focused).toBe('whiteboard');
});

it('goes back to the pane the person was in when the activity was already open', () => {
  const view = mount();
  act(() => {
    stage.open('tool:live-qa');
    stage.open('programming');
  });
  summon({ surface: 'tool', toolId: 'live-qa' }, () => view.rerender(tree()));
  expect(stage.focused).toBe('tool:live-qa');
  clickToastAction();
  // Nothing was newly opened, so nothing closes; focus returns.
  expect(stage.openIds).toEqual(['tool:live-qa', 'programming']);
  expect(stage.focused).toBe('programming');
});

it('does not reopen an activity the person closed after the summon', () => {
  const view = mount();
  act(() => stage.open('whiteboard'));
  summon({ surface: 'tool', toolId: 'live-qa' }, () => view.rerender(tree()));
  act(() => stage.close('whiteboard'));
  clickToastAction();
  expect(stage.openIds).toEqual([]);
});

it('restores the side drawer the person had before the summon', () => {
  drawerNow = 'chat';
  const view = mount();
  summon({ surface: 'tool', toolId: 'live-qa' }, () => view.rerender(tree()));
  // They open another drawer, then change their mind and go back.
  drawerNow = 'participants';
  view.rerender(tree());
  onDrawer.mockClear();
  clickToastAction();
  expect(onDrawer).toHaveBeenCalledWith('chat');
});

it('only closes the brought-in activity once the person has moved on', () => {
  const view = mount();
  act(() => stage.open('whiteboard'));
  summon({ surface: 'tool', toolId: 'live-qa' }, () => view.rerender(tree()));
  // They go to the pen board on their own; the toast is now stale.
  act(() => stage.open('tool:pen-whiteboard'));
  view.rerender(tree());
  onDrawer.mockClear();
  clickToastAction();
  expect(stage.openIds).toEqual(['whiteboard', 'tool:pen-whiteboard']);
  expect(stage.focused).toBe('tool:pen-whiteboard');
  expect(onDrawer).not.toHaveBeenCalled();
});

it('sends no Follow or Summon from someone who cannot manage participants', () => {
  mount();
  expect(nav.allowed).toBe(false);
  act(() => nav.summon(['leader'], { surface: 'document' }));
  act(() => nav.startLeading('everyone'));
  expect(requestNavigation).not.toHaveBeenCalled();
  expect(nav.leading).toBeNull();
  expect(nav.paused).toBe(false);
});

it('summons a host’s chosen people into an activity with its placement', () => {
  canManage = true;
  mount();
  act(() =>
    nav.summon(['leader'], { surface: 'tool', toolId: 'live-qa' }, 'only')
  );
  expect(requestNavigation).toHaveBeenCalledWith({
    mode: 'summon',
    targets: ['leader'],
    view: { surface: 'tool', toolId: 'live-qa' },
    placement: 'only',
  });
  // The room paces requests; a second one waits instead of being sent.
  act(() => nav.summon('everyone'));
  expect(requestNavigation).toHaveBeenCalledOnce();
});

it('shows a summoned activity alone and goes back to the person’s own view', () => {
  const view = mount();
  act(() => {
    stage.open('programming');
    stage.open('document');
  });
  deliver({ surface: 'tool', toolId: 'live-qa' }, 'summon', true, {
    placement: 'only',
  });
  view.rerender(tree());
  expect(stage.openIds).toEqual(['tool:live-qa']);
  clickToastAction();
  expect(stage.openIds).toEqual(['programming', 'document']);
});

it('asks before moving the person when the room requires it', () => {
  const view = mount();
  act(() => stage.open('programming'));
  deliver({ surface: 'document' }, 'summon', true, { ask: true });
  view.rerender(tree());
  // Nothing moved until they accept.
  expect(stage.openIds).toEqual(['programming']);
  expect(vi.mocked(toast).mock.calls.at(-1)?.[0]).toBe(
    `Lan summons you to ${messages.meet.call.surfaces.document}`
  );
  clickToastAction();
  expect(stage.focused).toBe('document');
});

it('returns to the person’s own view on breaking away, then follows again', () => {
  const view = mount();
  act(() => stage.open('programming'));
  deliver({ surface: 'document' }, 'follow');
  view.rerender(tree());
  expect(nav.following?.leaderId).toBe('leader');
  expect(stage.openIds).toEqual(['programming', 'document']);

  act(() => nav.stopFollowing());
  view.rerender(tree());
  expect(requestNavigation).toHaveBeenCalledExactlyOnceWith({
    mode: 'follow.stop',
  });
  expect(nav.following).toBeNull();
  expect(stage.locked).toBe(false);
  expect(stage.openIds).toEqual(['programming']);
  // The presenter still leads them, so they can follow again.
  expect(nav.presenter?.leaderId).toBe('leader');

  deliver({ surface: 'tool', toolId: 'live-qa' }, 'follow.update');
  view.rerender(tree());
  // Updates do not pull someone who broke away.
  expect(stage.focused).toBe('programming');
  act(() => nav.follow());
  view.rerender(tree());
  expect(nav.following?.leaderId).toBe('leader');
  expect(stage.focused).toBe('tool:live-qa');

  deliver(undefined, 'follow.stop');
  view.rerender(tree());
  expect(nav.following).toBeNull();
  expect(nav.presenter).toBeNull();
});

it('shows everyone who follows whom from room presence', () => {
  people.peer = {
    userId: 'peer',
    displayName: 'Phong',
    followingUserId: 'leader',
  };
  try {
    const view = mount();
    expect(nav.groups).toEqual([
      {
        leader: { userId: 'leader', displayName: 'Lan', avatarUrl: undefined },
        followers: [
          { userId: 'peer', displayName: 'Phong', avatarUrl: undefined },
        ],
      },
    ]);
    deliver({ surface: 'document' }, 'follow');
    view.rerender(tree());
    expect(nav.groups[0]?.followers.map((person) => person.userId)).toEqual([
      'me',
      'peer',
    ]);
  } finally {
    delete people.peer;
  }
});

it('asks before following a presenter when auto-follow is off', () => {
  localStorage.setItem('meet:auto-follow', 'off');
  const view = mount();
  expect(nav.autoFollow).toBe(false);
  deliver({ surface: 'document' }, 'follow');
  view.rerender(tree());
  expect(nav.following).toBeNull();
  expect(nav.presenter?.leaderId).toBe('leader');
  expect(stage.openIds).toEqual([]);
  clickToastAction();
  view.rerender(tree());
  expect(nav.following?.leaderId).toBe('leader');
  expect(stage.openIds).toEqual(['document']);
  act(() => nav.setAutoFollow(true));
  expect(localStorage.getItem('meet:auto-follow')).toBeNull();
});

it.each(['summon', 'follow'] as const)(
  'restores an automatically minimized layout for an incoming %s',
  (mode) => {
    const view = mount();
    act(() => stage.open('programming'));
    sharers = ['leader'];
    view.rerender(tree());
    expect(presenting.autoMinimized).toBe(true);
    deliver({ surface: 'document' }, mode);
    view.rerender(tree());
    expect(stage.focused).toBe('document');
    expect(presenting.minimized).toBe(false);
  }
);

it('keeps activities minimized when summoned to the people view or going back', () => {
  const { rerender } = mount();
  act(() => stage.open('document'));
  sharers = ['leader'];
  rerender(tree());
  expect(presenting.autoMinimized).toBe(true);

  deliver({ surface: 'stage' }, 'summon');
  rerender(tree());
  expect(presenting.autoMinimized).toBe(true);

  clickToastAction();
  expect(presenting.autoMinimized).toBe(true);
  expect(stage.focused).toBe('document');
});

it('restores a manually minimized activity for a forced Summon and names the leader', () => {
  const { rerender } = mount();
  act(() => stage.open('programming'));
  act(() => presenting.minimize());

  deliver({ surface: 'document' }, 'summon');
  rerender(tree());

  expect(screen.queryByRole('button', { name: /^Reopen / })).toBeNull();
  expect(screen.getByText('document activity')).toBeTruthy();
  expect(screen.getByRole('status').textContent).toBe('Brought here by Lan');
});

it('pulses the minimized chip and announces an activity opened through Follow', () => {
  const { rerender } = mount();
  act(() => stage.open('programming'));
  deliver({ surface: 'stage' }, 'follow', false);
  rerender(tree());
  // Accept the invitation without restoring the activities.
  clickToastAction();
  act(() => presenting.minimize());

  deliver({ surface: 'document' }, 'follow.update', false);
  rerender(tree());

  expect(nav.following?.leaderId).toBe('leader');
  const chip = screen.getByRole('button', {
    name: `Reopen ${messages.meet.collaboration.document}`,
  });
  expect(chip.querySelector('[class*="animate-pulse"]')).toBeTruthy();
  expect(screen.getByRole('status').textContent).toBe(
    `Lan opened ${messages.meet.collaboration.document}`
  );
});

it('closes a locked follower stage on activity.close and skips the toast when not open', () => {
  const { rerender } = mount();
  deliver({ surface: 'document' }, 'follow', true);
  rerender(tree());
  expect(nav.following?.leaderId).toBe('leader');
  expect(stage.locked).toBe(true);
  expect(stage.openIds).toEqual(['document']);

  vi.mocked(toast).mockClear();
  deliver({ surface: 'document' }, 'activity.close', true);
  rerender(tree());
  expect(stage.openIds).toEqual([]);
  expect(vi.mocked(toast)).toHaveBeenCalledTimes(1);

  // Closing an activity that is already closed does not toast again.
  vi.mocked(toast).mockClear();
  deliver({ surface: 'document' }, 'activity.close', true);
  rerender(tree());
  expect(vi.mocked(toast)).not.toHaveBeenCalled();
});

it('keeps the host activity open if Close for everyone is rejected, and closes once accepted', async () => {
  canManage = true;
  const { rerender } = mount();
  act(() => stage.open('document'));
  rerender(tree());
  expect(stage.openIds).toEqual(['document']);

  closeActivityForEveryone.mockRejectedValueOnce(
    new Error('navigation_rate_limited')
  );
  let accepted: boolean | undefined;
  await act(async () => {
    accepted = await nav.closeActivityForEveryone('document');
  });
  rerender(tree());
  expect(stage.openIds).toEqual(['document']);
  // The close menu reads this to say the room declined.
  expect(accepted).toBe(false);

  closeActivityForEveryone.mockResolvedValueOnce(undefined);
  await act(async () => {
    accepted = await nav.closeActivityForEveryone('document');
  });
  rerender(tree());
  expect(stage.openIds).toEqual([]);
  expect(accepted).toBe(true);
});
