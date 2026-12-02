// @vitest-environment jsdom
import type {
  MeetRealtimePresence,
  MeetRealtimeWaitingParticipant,
} from '@tuturuuu/realtime/meet';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import {
  PEOPLE_PANEL_SCROLL_CLASS,
  ParticipantsPanel,
} from './participants-panel';
import { SidePanel } from './side-panel';

afterEach(cleanup);

const copy = messages.meet.call;
const people = copy.people_panel;

const person = (
  userId: string,
  displayName: string,
  patch: Partial<MeetRealtimePresence> = {}
) =>
  ({
    userId,
    displayName,
    role: 'speaker',
    joinedAt: '',
    lastSeenAt: '',
    media: { audioEnabled: true, videoEnabled: false, screenEnabled: false },
    ...patch,
  }) as MeetRealtimePresence;

const roster = [
  person('host', 'Thanh', { role: 'host' }),
  person('cohost', 'Lan', { canManageParticipants: true }),
  person('minh', 'Minh'),
  person('an', 'Ân Lê', { guest: true }),
  person('ha', 'Nguyễn Hà', { role: 'viewer' }),
];

const waiting: MeetRealtimeWaitingParticipant[] = [
  { userId: 'w1', displayName: 'Quân', requestedAt: '2026-01-01T00:00:00Z' },
  { userId: 'w2', displayName: 'Vy', requestedAt: '2026-01-01T00:00:01Z' },
];

type Props = ComponentProps<typeof ParticipantsPanel>;

function renderPanel(patch: Partial<Props> = {}) {
  const props: Props = {
    approved: [],
    canManage: false,
    onDecideAdmission: vi.fn(),
    onForget: vi.fn(),
    onMute: vi.fn(),
    onRemove: vi.fn(),
    participants: roster,
    raisedHandUserIds: [],
    selfUserId: 'host',
    waiting: [],
    ...patch,
  };
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <ParticipantsPanel {...props} />
    </NextIntlClientProvider>
  );
  return props;
}

const group = (label: string) =>
  screen.getByRole('heading', { name: new RegExp(`^${label}`) }).parentElement
    ?.parentElement as HTMLElement;
const names = (section: HTMLElement) =>
  within(section)
    .getAllByRole('listitem')
    .map((row) => row.querySelector('.font-medium')?.textContent);
const actionsFor = (name: string) =>
  screen.queryByRole('button', { name: `Actions for ${name}`, hidden: true });

describe('people panel', () => {
  it('groups hosts and co-hosts, speakers and attendees with counts and badges', () => {
    renderPanel({ raisedHandUserIds: ['minh'] });
    expect(
      screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)
    ).toEqual([
      `${people.group_hosts}2`,
      `${people.group_speakers}2`,
      `${people.group_attendees}1`,
    ]);
    expect(names(group(people.group_hosts))).toEqual(['Thanh', 'Lan']);
    expect(names(group(people.group_speakers))).toEqual(['Minh', 'Ân Lê']);
    const self = within(group(people.group_hosts)).getAllByRole('listitem')[0];
    expect(within(self as HTMLElement).getByText(copy.you)).toBeTruthy();
    expect(within(self as HTMLElement).getByText(people.host)).toBeTruthy();
    expect(
      screen.getByRole('button', { name: copy.participant_identity.guest })
    ).toBeTruthy();
    expect(screen.getByText(copy.hand_raised)).toBeTruthy();
  });

  it('searches without case or diacritics and says when nothing matches', () => {
    renderPanel();
    const search = screen.getByRole('searchbox', { name: people.search });
    fireEvent.change(search, { target: { value: 'nguyen' } });
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getByText('Nguyễn Hà')).toBeTruthy();
    fireEvent.change(search, { target: { value: 'nobody' } });
    expect(screen.getByRole('status').textContent).toBe(
      copy.room_tools.no_matches
    );
  });

  it('offers row actions only to people who manage the room, never on themselves', () => {
    renderPanel();
    expect(actionsFor('Minh')).toBeNull();
    cleanup();
    const summon = vi.fn();
    renderPanel({
      canManage: true,
      isHost: true,
      onPromote: vi.fn(),
      navigation: {
        allowed: true,
        paused: false,
        leading: null,
        summon,
        startLeading: vi.fn(),
      },
    });
    expect(actionsFor('Thanh')).toBeNull();
    fireEvent.keyDown(actionsFor('Nguyễn Hà') as HTMLElement, {
      key: 'Enter',
    });
    expect(
      screen.getByRole('menuitem', { name: copy.promote_to_speaker })
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('menuitem', { name: people.summon }));
    expect(summon).toHaveBeenCalledWith(['ha']);
  });

  it('keeps host-only and Follow & Summon actions away from co-hosts without them', () => {
    renderPanel({
      canManage: true,
      isHost: false,
      onPromote: vi.fn(),
      selfUserId: 'cohost',
      navigation: {
        allowed: false,
        paused: false,
        leading: null,
        summon: vi.fn(),
        startLeading: vi.fn(),
      },
    });
    fireEvent.keyDown(actionsFor('Nguyễn Hà') as HTMLElement, {
      key: 'Enter',
    });
    expect(
      screen.queryByRole('menuitem', { name: copy.promote_to_speaker })
    ).toBeNull();
    expect(screen.queryByRole('menuitem', { name: people.summon })).toBeNull();
    expect(
      screen.getByRole('menuitem', { name: copy.remove_participant })
    ).toBeTruthy();
  });

  it('shows the waiting room to managers only, and confirms Deny all', () => {
    renderPanel({ waiting });
    expect(screen.queryByText(people.group_waiting)).toBeNull();
    cleanup();
    const onAdmitAll = vi.fn();
    const onDenyAll = vi.fn();
    const onDecideAdmission = vi.fn();
    renderPanel({
      canManage: true,
      waiting,
      onAdmitAll,
      onDenyAll,
      onDecideAdmission,
    });
    expect(names(group(people.group_waiting))).toEqual(['Quân', 'Vy']);
    fireEvent.click(screen.getByRole('button', { name: `${copy.admit}: Vy` }));
    expect(onDecideAdmission).toHaveBeenCalledWith('w2', true);
    fireEvent.click(screen.getByRole('button', { name: 'Admit all (2)' }));
    expect(onAdmitAll).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Deny all (2)' }));
    const dialog = screen.getByRole('alertdialog');
    expect(within(dialog).getByText(people.deny_all_title)).toBeTruthy();
    expect(onDenyAll).not.toHaveBeenCalled();
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Deny all (2)' })
    );
    expect(onDenyAll).toHaveBeenCalledOnce();
  });

  it('moves between rows with one tab stop and opens actions with Enter', () => {
    renderPanel({ canManage: true });
    const rows = screen.getAllByRole('listitem');
    expect(rows.map((row) => row.tabIndex)).toEqual([0, -1, -1, -1, -1]);
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(rows[0]);
    fireEvent.keyDown(rows[0] as HTMLElement, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(rows[1]);
    expect(rows[1]?.tabIndex).toBe(0);
    fireEvent.keyDown(rows[1] as HTMLElement, { key: 'End' });
    expect(document.activeElement).toBe(rows[4]);
    fireEvent.keyDown(rows[4] as HTMLElement, { key: 'Home' });
    expect(document.activeElement).toBe(rows[0]);
    // The viewer's own row has no actions, so Enter does nothing there.
    fireEvent.keyDown(rows[0] as HTMLElement, { key: 'Enter' });
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.keyDown(rows[0] as HTMLElement, { key: 'ArrowDown' });
    fireEvent.keyDown(rows[1] as HTMLElement, { key: 'Enter' });
    expect(
      screen.getByRole('menuitem', { name: copy.remove_participant })
    ).toBeTruthy();
  });
});

it('hides the microphone badge in a presence-only room and keeps the name', () => {
  const ada = person('self', 'Ada', {
    media: { audioEnabled: false, videoEnabled: false, screenEnabled: false },
  });
  const props = {
    approved: [],
    canManage: false,
    onDecideAdmission: vi.fn(),
    onForget: vi.fn(),
    onMute: vi.fn(),
    onRemove: vi.fn(),
    participants: [ada],
    raisedHandUserIds: ['self'],
    selfUserId: 'self',
    waiting: [],
  };
  const { rerender } = render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <ParticipantsPanel {...props} settings={{ transport: 'media' }} />
    </NextIntlClientProvider>
  );
  expect(screen.getByText('Ada')).toBeTruthy();
  expect(screen.getByText(copy.microphone_muted)).toBeTruthy();
  rerender(
    <NextIntlClientProvider locale="en" messages={messages}>
      <ParticipantsPanel {...props} settings={{ transport: 'presence' }} />
    </NextIntlClientProvider>
  );
  expect(screen.getByText('Ada')).toBeTruthy();
  expect(screen.queryByText(copy.microphone_muted)).toBeNull();
});

it('keeps notes sharing out of the host participants panel', () => {
  renderPanel({ canManage: true, isHost: true, participants: [] });
  expect(screen.queryByRole('switch', { name: copy.share_notes })).toBeNull();
  expect(screen.queryByText(copy.share_notes_hint)).toBeNull();
});

it('shows leading icons on Admins and Permissions and a count badge in the panel header', () => {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <SidePanel
        accountId="host"
        approved={[]}
        canManage
        chat={[]}
        meetingId="m-1"
        onClose={vi.fn()}
        onDecideAdmission={vi.fn()}
        onForget={vi.fn()}
        onMute={vi.fn()}
        onRemove={vi.fn()}
        onSendChat={vi.fn()}
        onCamerasLockedChange={vi.fn()}
        panel="participants"
        participants={roster}
        selfUserId="host"
        stage={{ raisedHandUserIds: [], activeSpeakerIds: [] }}
        waiting={[]}
      />
    </NextIntlClientProvider>
  );
  const headerHeading = screen.getByRole('heading', { level: 2 });
  expect(headerHeading.textContent).toBe(`${people.title}${roster.length}`);
  expect(headerHeading.textContent).not.toContain(`(${roster.length})`);
  expect(
    headerHeading.querySelector('[data-slot="panel-header-count"]')?.textContent
  ).toBe(String(roster.length));
  const hostsHeading = screen.getByRole('heading', {
    level: 3,
    name: new RegExp(`^${people.group_hosts}`),
  });
  expect(hostsHeading.querySelector('svg')).not.toBeNull();
  const permissionsTrigger = screen.getByRole('button', {
    name: 'Permissions',
  });
  expect(permissionsTrigger.querySelector('svg')).not.toBeNull();
});

it('keeps panel rows and their trailing controls inside the panel at any width', () => {
  renderPanel({
    canManage: true,
    isHost: true,
    onSettingsChange: vi.fn(),
    approved: [{ userId: 'away', displayName: 'Phương' }],
  });
  const classes = (element: Element | null | undefined) =>
    (element?.getAttribute('class') ?? '').split(/\s+/);
  // Radix's `display: table` content wrapper must not size to its widest row.
  const scroll = screen.getByTestId('participants-panel-scroll');
  expect(classes(scroll)).toEqual(
    expect.arrayContaining(PEOPLE_PANEL_SCROLL_CLASS.split(' '))
  );
  expect(PEOPLE_PANEL_SCROLL_CLASS).toContain(
    '[&_[data-radix-scroll-area-viewport]>div]:!block'
  );
  expect(PEOPLE_PANEL_SCROLL_CLASS).toContain(
    '[&_[data-radix-scroll-area-viewport]>div]:max-w-full'
  );
  // The filter chips wrap in a narrow panel; the permissions button keeps its
  // size and place beside them.
  expect(
    classes(screen.getByRole('radiogroup', { name: people.filter_label }))
  ).toEqual(expect.arrayContaining(['min-w-0', 'flex-1', 'flex-wrap']));
  const permissions = screen.getByRole('button', { name: 'Permissions' });
  expect(classes(permissions)).toContain('shrink-0');
  // Its toggles scroll inside the popover on a short screen.
  fireEvent.click(permissions);
  expect(classes(screen.getByRole('dialog', { name: 'Permissions' }))).toEqual(
    expect.arrayContaining([
      'overflow-y-auto',
      'max-h-[min(36rem,var(--radix-popover-content-available-height))]',
    ])
  );
});

describe('trusted attendees', () => {
  const trusted = [
    { userId: 'minh', displayName: 'Minh' },
    { userId: 'away', displayName: 'Phương' },
  ];

  it('marks trusted people in the call and lists the absent ones, dimmed, in the same list', () => {
    const props = renderPanel({
      canManage: true,
      isHost: true,
      approved: trusted,
    });
    const minh = within(group(people.group_speakers))
      .getAllByRole('listitem')
      .find((row) => within(row).queryByText('Minh')) as HTMLElement;
    expect(within(minh).getByText(people.trusted)).toBeTruthy();
    const awayRows = within(group(people.group_away)).getAllByRole('listitem');
    expect(awayRows).toHaveLength(1);
    const away = awayRows[0] as HTMLElement;
    expect(within(away).getByText('Phương')).toBeTruthy();
    fireEvent.click(
      within(away).getByRole('button', {
        name: `${copy.forget_approval}: Phương`,
      })
    );
    expect(props.onForget).toHaveBeenCalledWith('away');
  });

  it('filters between everyone, the people in the call and the trusted ones', () => {
    renderPanel({ canManage: true, isHost: true, approved: trusted });
    const chip = (key: 'all' | 'in_call' | 'trusted') =>
      screen.getByRole('radio', {
        name: new RegExp(`^${people[`filter_${key}`]}`),
      });
    expect(chip('all').textContent).toContain(String(roster.length + 1));
    expect(chip('trusted').textContent).toContain('2');
    fireEvent.click(chip('in_call'));
    expect(screen.queryByText('Phương')).toBeNull();
    fireEvent.click(chip('trusted'));
    expect(screen.getByText('Phương')).toBeTruthy();
    expect(screen.getByText('Minh')).toBeTruthy();
    expect(screen.queryByText('Lan')).toBeNull();
    expect(screen.getByText(copy.approved_people_hint)).toBeTruthy();
  });

  it('lets the host stop trusting someone in the call from their actions', async () => {
    const props = renderPanel({
      canManage: true,
      isHost: true,
      approved: trusted,
    });
    fireEvent.keyDown(actionsFor('Minh') as HTMLElement, { key: 'Enter' });
    fireEvent.click(
      await screen.findByRole('menuitem', { name: copy.forget_approval })
    );
    expect(props.onForget).toHaveBeenCalledWith('minh');
  });

  it('forgets a signed-in person by their trusted entry, not their call id', async () => {
    const props = renderPanel({
      canManage: true,
      isHost: true,
      participants: [
        ...roster,
        person('device-7', 'Bảo', { accountId: 'account-7' }),
      ],
      approved: [{ userId: 'account-7', displayName: 'Bảo' }],
    });
    // Present by account, so not also listed as away.
    expect(screen.queryByRole('heading', { name: /^Not in call/ })).toBeNull();
    fireEvent.keyDown(actionsFor('Bảo') as HTMLElement, { key: 'Enter' });
    fireEvent.click(
      await screen.findByRole('menuitem', { name: copy.forget_approval })
    );
    expect(props.onForget).toHaveBeenCalledWith('account-7');
  });

  it('keeps the Trusted filter and its empty state after the last entry goes', () => {
    const props: Props = {
      approved: trusted,
      canManage: true,
      isHost: true,
      onDecideAdmission: vi.fn(),
      onForget: vi.fn(),
      onMute: vi.fn(),
      onRemove: vi.fn(),
      participants: roster,
      raisedHandUserIds: [],
      selfUserId: 'host',
      waiting,
    };
    const view = (approved: Props['approved']) => (
      <NextIntlClientProvider locale="en" messages={messages}>
        <ParticipantsPanel {...props} approved={approved} />
      </NextIntlClientProvider>
    );
    const { rerender } = render(view(trusted));
    fireEvent.click(
      screen.getByRole('radio', {
        name: new RegExp(`^${people.filter_trusted}`),
      })
    );
    // The waiting room stays reachable under every filter.
    expect(screen.getByText('Quân')).toBeTruthy();
    rerender(view([]));
    expect(screen.getByText(copy.approved_empty)).toBeTruthy();
    fireEvent.click(
      screen.getByRole('radio', { name: new RegExp(`^${people.filter_all}`) })
    );
    expect(screen.queryByRole('radio')).toBeNull();
  });

  it('shows co-hosts and attendees no trusted list, marks or filters', () => {
    renderPanel({ canManage: true, isHost: false, approved: trusted });
    expect(screen.queryByText(people.trusted)).toBeNull();
    expect(screen.queryByText('Phương')).toBeNull();
    expect(screen.queryByRole('radio')).toBeNull();
  });
});
