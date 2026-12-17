// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import { NuqsTestingAdapter } from 'nuqs/adapters/testing';
import type { ComponentProps, ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import type { RoomNavigation } from '../hooks/use-room-navigation';
import { INITIAL_CALL_STATE } from '../lib/call-state';
import { meetTools } from '../tools/registry';
import type { MeetRoomController } from '../lib/room-controller';
import { CallControlDock } from './call-control-dock';
import { MeetSettingsProvider } from '../../meet-settings/open-settings';
import { useSettingsDialogUrlState } from '@tuturuuu/ui/hooks/use-settings-dialog-url-state';

// Tooltips render inline so their text can be read without hovering.
vi.mock('@tuturuuu/ui/tooltip', () => ({
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipContent: ({ children }: { children: ReactNode }) => (
    <span role="tooltip">{children}</span>
  ),
}));
const ux = vi.hoisted(() => ({ v2: false }));
vi.mock('../prejoin/prejoin-context', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useMeetUxV2: () => ux.v2,
}));
vi.mock('./call-extras', () => ({
  CallExtras: () => null,
  CallExtrasDialogs: () => null,
  useCallExtrasDialog: () => [null, () => undefined],
}));
vi.mock('./call-reactions', () => ({
  CallReactionsMenu: () => null,
  ReactionPicker: () => null,
}));

const call = messages.meet.call;
const noop = () => undefined;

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
  cleanup();
  ux.v2 = false;
  vi.unstubAllGlobals();
});

function nav(others: number): RoomNavigation {
  return {
    allowed: true,
    autoAccept: true,
    autoFollow: true,
    canManage: true,
    follow: vi.fn(),
    followers: [],
    following: null,
    groups: [],
    leading: null,
    presenter: null,
    selfUserId: 'self',
    setAutoAccept: vi.fn(),
    setAutoFollow: vi.fn(),
    onStage: true,
    others: Array.from({ length: others }, (_, index) => ({
      userId: `user-${index}`,
      displayName: `Person ${index}`,
    })),
    paused: false,
    startLeading: vi.fn(),
    stopFollowing: vi.fn(),
    stopLeading: vi.fn(),
    summon: vi.fn(),
    surfaceName: 'Stage',
    view: { surface: 'stage' },
  } as unknown as RoomNavigation;
}

const room = {
  state: { ...INITIAL_CALL_STATE, role: 'host' },
  media: { audioEnabled: true, videoEnabled: true, screenEnabled: false },
  cameraLook: { filter: 'none' },
  react: noop,
  updateSettings: noop,
} as unknown as MeetRoomController;

function SettingsProbe() {
  return (
    <output>{useSettingsDialogUrlState().open ? 'settings open' : ''}</output>
  );
}

function renderDock(props: Partial<ComponentProps<typeof CallControlDock>>) {
  const toggle = { active: false, toggle: vi.fn() };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <NuqsTestingAdapter hasMemory>
          <MeetSettingsProvider account={null}>
            <CallControlDock
              meetingId="5e5217de-9bb3-4e20-8d99-526ad3e7e34f"
              room={room}
              canManage
              panel={null}
              personal={toggle}
              onDrawer={noop}
              sharedAudio={
                { microphonePaused: false } as ComponentProps<
                  typeof CallControlDock
                >['sharedAudio']
              }
              busyDevices={{}}
              runMediaAction={noop}
              recording={
                { isBusy: false, toggle: vi.fn() } as unknown as ComponentProps<
                  typeof CallControlDock
                >['recording']
              }
              handRaised={false}
              participantCount={2}
              unreadChat={0}
              onLeave={noop}
              roomTools={{
                canConfigure: false,
                canUse: false,
                showPreview: false,
              }}
              tools={{ shown: [], openIds: [], toggle: noop }}
              activities={{ liveControl: null, controls: null, entries: [] }}
              programming={toggle}
              document={toggle}
              board={toggle}
              layout="auto"
              setLayout={noop}
              nav={nav(2)}
              {...props}
            />
            <SettingsProbe />
          </MeetSettingsProvider>
        </NuqsTestingAdapter>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

const openMore = () =>
  fireEvent.click(screen.getByRole('button', { name: call.more_actions }));
const menu = () =>
  within(screen.getByRole('dialog', { name: call.more_actions }));

const title = call.follow.title;

it.each(['host', 'speaker'] as const)(
  'opens the join QR from More for a %s, under Room guidance',
  (role) => {
    ux.v2 = true;
    renderDock({
      room: { ...room, state: { ...INITIAL_CALL_STATE, role } },
    });
    openMore();
    const row = within(
      menu().getByRole('group', { name: call.more_groups.guidance })
    ).getByRole('button', { name: call.join_qr.title });
    expect(row.getAttribute('aria-haspopup')).toBe('dialog');
    fireEvent.click(row);
    expect(
      screen.getByRole('dialog', { name: call.join_qr.title })
    ).toBeTruthy();
    expect(
      screen.queryByRole('dialog', { name: call.more_actions })
    ).toBeNull();
  }
);

it('keeps the bar free of a where-you-are label off the stage', () => {
  renderDock({
    nav: { ...nav(2), onStage: false, surfaceName: 'Shared document' },
  });
  const bar = screen.getByRole('group', { name: call.control_bar });
  expect(within(bar).queryByText(/Shared document/)).toBeNull();
});

it('has no join QR in the classic room', () => {
  renderDock({});
  openMore();
  expect(menu().queryByRole('button', { name: call.join_qr.title })).toBeNull();
});

it('offers one Follow & Summon entry in More that opens one panel', () => {
  renderDock({});
  expect(screen.queryByRole('button', { name: title })).toBeNull();
  openMore();
  expect(menu().getAllByRole('button', { name: title })).toHaveLength(1);
  // The old separate rows and their label are gone.
  expect(menu().queryByText('Guide the room')).toBeNull();
  expect(menu().queryByRole('button', { name: 'Summon' })).toBeNull();
  fireEvent.click(menu().getByRole('button', { name: title }));
  const panel = within(screen.getByRole('dialog', { name: title }));
  // Leading the room and a one-off Summon share the people picker.
  expect(panel.getByRole('button', { name: 'Present' })).toBeTruthy();
  expect(panel.getByRole('button', { name: 'Summon' })).toBeTruthy();
  expect(panel.getByLabelText(call.navigation.auto_accept)).toBeTruthy();
});

it('opens the same panel from an activity and returns focus to Activities', async () => {
  renderDock({
    revealActivity: vi.fn(),
    tools: {
      shown: meetTools.filter(({ id }) => id === 'polls'),
      openIds: [],
      toggle: noop,
    },
  });
  const trigger = screen.getByRole('button', { name: call.activities.button });
  fireEvent.click(trigger);
  const entry = screen.getByRole('button', {
    name: `Follow & Summon for ${call.polls.title}`,
  });
  fireEvent.keyDown(entry, { key: 'Enter' });
  // One menu per activity: the Bring everyone here shortcut and the panel.
  expect(
    screen.getAllByRole('menuitem').map((item) => item.textContent)
  ).toEqual([
    call.activities.bring_everyone,
    call.activities.follow_summon_more,
  ]);
  fireEvent.click(
    screen.getByRole('menuitem', { name: call.activities.follow_summon_more })
  );

  const panel = await screen.findByRole('dialog', { name: title });
  expect(panel.contains(document.activeElement)).toBe(true);
  // The activity is the Summon destination, shown alone or alongside.
  expect(within(panel).getByText(call.summon.only)).toBeTruthy();
  expect(within(panel).getByText(call.summon.alongside)).toBeTruthy();
  fireEvent.keyDown(panel, { key: 'Escape' });
  await waitFor(() => expect(document.activeElement).toBe(trigger));
});

it('locks Follow & Summon for a host alone and says why in the row', () => {
  renderDock({ nav: nav(0) });
  openMore();
  const row = menu().getByRole('button', { name: title });
  expect(row.getAttribute('aria-disabled')).toBe('true');
  // The reason is inline secondary text and the row's description, not a
  // floating tooltip.
  const note = menu().getByText(call.navigation.alone_row);
  expect(row.contains(note)).toBe(true);
  expect(row.getAttribute('aria-describedby')).toContain(note.id);
  expect(menu().queryByRole('tooltip')).toBeNull();
  fireEvent.click(row);
  expect(screen.queryByRole('dialog', { name: title })).toBeNull();
  // The menu stays open on a locked row.
  expect(menu().getByRole('button', { name: title })).toBeTruthy();
});

it('shows attendees whom they follow, the way back and auto-follow', () => {
  const stopFollowing = vi.fn();
  renderDock({
    nav: {
      ...nav(2),
      allowed: false,
      canManage: false,
      following: { leaderId: 'user-0', name: 'Lan' },
      stopFollowing,
    } as unknown as RoomNavigation,
  });
  openMore();
  fireEvent.click(menu().getByRole('button', { name: title }));
  const panel = within(screen.getByRole('dialog', { name: title }));
  expect(panel.getByText("You're following Lan")).toBeTruthy();
  expect(panel.queryByRole('button', { name: 'Present' })).toBeNull();
  expect(panel.getByLabelText(call.follow.auto)).toBeTruthy();
  fireEvent.click(panel.getByRole('button', { name: call.follow.return }));
  expect(stopFollowing).toHaveBeenCalledOnce();
});

it('adds no live shortcut rows to More while nothing is live', () => {
  renderDock({
    activities: {
      liveControl: null,
      controls: <span data-testid="idle-controls" />,
      entries: [],
    },
  });
  openMore();
  expect(screen.queryByTestId('idle-controls')).toBeNull();
});

it('lists every live shortcut in More for people without tool access', () => {
  renderDock({
    activities: {
      liveControl: <button type="button">Live poll</button>,
      controls: (
        <>
          <button type="button">Live poll</button>
          <button type="button">Live Quiz Arena</button>
        </>
      ),
      entries: [],
    },
  });
  fireEvent.click(
    screen.getByRole('button', { name: call.more_actions_activity })
  );
  expect(menu().getByRole('button', { name: 'Live poll' })).toBeTruthy();
  expect(menu().getByRole('button', { name: 'Live Quiz Arena' })).toBeTruthy();
});

it('gives every Activities sidebar entry a distinct name with the room timer on', () => {
  renderDock({
    room: {
      ...room,
      state: { ...room.state, classRole: 'host', classTimerEnabled: true },
    } as unknown as MeetRoomController,
    roomTools: { canConfigure: true, canUse: true, showPreview: false },
    tools: { shown: meetTools, openIds: [], toggle: noop },
  });
  fireEvent.click(screen.getByRole('button', { name: call.activities.button }));
  const names = within(
    screen.getByRole('navigation', { name: call.activities.title })
  )
    .getAllByRole('button')
    .map((button) => button.textContent?.trim());
  expect(names).toContain(call.class_timer);
  expect(names).toContain(call.tools.timer.title);
  expect(new Set(names).size).toBe(names.length);
});

it('opens Transcript and notes as a panel row, not a switch, for readers', () => {
  const openTranscript = vi.fn();
  renderDock({ openTranscript });
  openMore();
  const ai = messages.meet.ai.title;
  expect(menu().queryByRole('switch', { name: ai })).toBeNull();
  const row = menu().getByRole('button', { name: ai });
  expect(row.hasAttribute('aria-pressed')).toBe(false);
  expect(row.querySelectorAll('svg')).toHaveLength(2);
  fireEvent.click(row);
  expect(openTranscript).toHaveBeenCalledOnce();
  // Opening the panel closes the menu.
  expect(screen.queryByRole('dialog', { name: call.more_actions })).toBeNull();
  cleanup();
  renderDock({});
  openMore();
  expect(menu().queryByText(ai)).toBeNull();
});

it('groups More into meeting, recording, room guidance, layout, and settings', () => {
  renderDock({ openTranscript: vi.fn() });
  openMore();
  const groups = menu()
    .getAllByRole('group')
    .map((group) => group.getAttribute('aria-labelledby'))
    .map((id) => document.getElementById(id ?? '')?.textContent);
  expect(groups).toEqual([
    call.more_groups.meeting,
    call.more_groups.recording,
    call.more_groups.guidance,
    call.more_groups.appearance,
    call.more_groups.settings,
  ]);
  const recording = within(
    menu().getByRole('group', { name: call.more_groups.recording })
  );
  expect(
    recording
      .getAllByRole('button')
      .map((row) => row.getAttribute('aria-label'))
  ).toEqual([call.start_recording, messages.meet.ai.title]);
  // The meeting itself: its info opens from More too.
  const meeting = within(
    menu().getByRole('group', { name: call.more_groups.meeting })
  );
  expect(
    meeting
      .getByRole('button', { name: call.meeting_info.button })
      .getAttribute('aria-haspopup')
  ).toBe('dialog');
  const settings = within(
    menu().getByRole('group', { name: call.more_groups.settings })
  );
  expect(
    settings
      .getByRole('button', { name: call.settings_title })
      .getAttribute('aria-haspopup')
  ).toBe('dialog');
  // Presence only is the one true on/off state here, so it is the switch.
  expect(menu().getAllByRole('switch')).toHaveLength(1);
  expect(
    settings.getByRole('switch', { name: call.presence_only })
  ).toBeTruthy();
});

it('lays More out as a wide menu of three-across tiles with row corners', () => {
  renderDock({ openTranscript: vi.fn() });
  openMore();
  const popover = screen.getByRole('dialog', { name: call.more_actions });
  expect(popover.className).toContain('w-96');
  expect(popover.className).not.toContain('w-80');
  const grid = menu()
    .getByRole('group', { name: call.more_groups.recording })
    .querySelector('.grid');
  // Three tiles and two gaps fit inside the border, the padding and a classic
  // 17px scrollbar, which shows once the menu is tall enough to scroll.
  const tileRem = Number(
    /minmax\(([\d.]+)rem/.exec(grid?.className ?? '')?.[1]
  );
  expect(3 * tileRem * 16 + 2 * 6).toBeLessThanOrEqual(384 - 2 - 20 - 17);
  const tile = menu().getByRole('button', { name: call.start_recording });
  expect(tile.className).toContain('rounded-lg');
  expect(tile.className).not.toMatch(/rounded-(xl|2xl|3xl)/);
  expect(tile.className).not.toContain('translate-y');
});

it('leaves attendees only the groups they can use', () => {
  renderDock({
    canManage: false,
    nav: { ...nav(2), allowed: false, canManage: false } as RoomNavigation,
  });
  openMore();
  expect(
    menu().queryByRole('group', { name: call.more_groups.recording })
  ).toBeNull();
  expect(
    menu().getByRole('group', { name: call.more_groups.guidance })
  ).toBeTruthy();
  expect(menu().queryByRole('switch')).toBeNull();
});

it('moves between More rows with the arrow keys', () => {
  const rects = vi
    .spyOn(HTMLElement.prototype, 'getClientRects')
    .mockReturnValue([{}] as unknown as DOMRectList);
  renderDock({ openTranscript: vi.fn() });
  openMore();
  const rows = menu().getAllByRole('button');
  const content = screen.getByRole('dialog', { name: call.more_actions });
  rows[0]?.focus();
  fireEvent.keyDown(document.activeElement as HTMLElement, {
    key: 'ArrowDown',
  });
  expect(document.activeElement).toBe(rows[1]);
  fireEvent.keyDown(content, { key: 'End' });
  expect(document.activeElement).toBe(
    within(content).getByRole('switch', { name: call.presence_only })
  );
  fireEvent.keyDown(document.activeElement as HTMLElement, {
    key: 'ArrowDown',
  });
  expect(document.activeElement).toBe(rows[0]);
  rects.mockRestore();
});

it('opens the meeting settings from More', async () => {
  renderDock({});
  openMore();
  fireEvent.click(menu().getByRole('button', { name: call.settings_title }));
  expect(await screen.findByText('settings open')).toBeTruthy();
});

it('puts the room timer controls in Activities for hosts and co-hosts', () => {
  const timerRoom = {
    ...room,
    state: { ...room.state, classRole: 'cohost', classTimerEnabled: true },
  } as unknown as MeetRoomController;
  renderDock({ room: timerRoom });
  fireEvent.click(screen.getByRole('button', { name: call.activities.button }));
  fireEvent.click(
    screen.getByRole('button', { name: `Open ${call.class_timer}` })
  );
  expect(screen.getByRole('button', { name: '5 min' })).toBeTruthy();
  cleanup();
  renderDock({
    room: {
      ...room,
      state: {
        ...room.state,
        classRole: 'participant',
        classTimerEnabled: true,
      },
    } as unknown as MeetRoomController,
  });
  // A participant who can start nothing keeps Activities, which says why,
  // and gets no room timer controls.
  fireEvent.click(screen.getByRole('button', { name: call.activities.button }));
  expect(screen.getByText(call.activities.unavailable.hosts_only)).toBeTruthy();
  expect(
    screen.queryByRole('button', { name: `Open ${call.class_timer}` })
  ).toBeNull();
});
