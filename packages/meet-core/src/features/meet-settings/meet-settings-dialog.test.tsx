// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { Dialog } from '@tuturuuu/ui/dialog';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  readMeeting: vi.fn(),
  writeMeeting: vi.fn(),
  readWorkspace: vi.fn(),
  writeWorkspace: vi.fn(),
  workspace: vi.fn(),
  shareNotes: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getWorkspace: api.workspace,
  getWorkspaceMeetSettings: api.readWorkspace,
  updateWorkspaceMeetSettings: api.writeWorkspace,
}));
vi.mock('@tuturuuu/internal-api/meet-call', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getMeetCallSettings: api.readMeeting,
  updateMeetCallSettings: api.writeMeeting,
}));
vi.mock('@tuturuuu/internal-api/meet-ai', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  updateMeetNotesSharing: api.shareNotes,
}));
vi.mock('next-intl/navigation', () => ({
  createNavigation: () => ({
    Link: 'a',
    usePathname: () => '/',
    useRouter: () => ({}),
  }),
}));
const toast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  dismiss: vi.fn(),
}));
vi.mock('@tuturuuu/ui/sonner', () => ({ toast }));
// Covered by their own tests; here they would only ask the network.
vi.mock('../call/components/recording-history', () => ({
  RecordingHistory: () => <div data-testid="recording-history" />,
}));
const audience = vi.hoisted(() => vi.fn((_wsId?: string) => ({})));
vi.mock('../live-assistant/use-mira-audience', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useMiraAudience: audience,
}));
vi.mock('../live-assistant/mira-audience-settings', () => ({
  MiraAudienceSettings: () => null,
}));
vi.mock('../meeting-ai-settings/room-ai-settings', () => ({
  RoomAiSettings: () => <div data-testid="room-ai" />,
}));

import messages from '../../../../../apps/meet/messages/en.json';
import { ScenarioRoomProvider } from '../call/scenario-room/scenario-room-context';
import { MeetSettingsDialog } from './meet-settings-dialog';
import { MEET_SETTINGS_GROUPS } from './pages';
import {
  control,
  copy,
  described,
  isDisabled,
  liveRoom,
  MEETING,
  openSettings,
  Providers,
  stubBrowser,
} from './settings-test-kit';
import type { MeetSettingsSurface } from './surface';

const account = { id: 'me' };
const member = { id: 'ws', name: 'Design', member: true };
const manager = { ...member, canManage: true };
const limits = { maxParticipants: 100, viewersByDefault: true };
const { fields, reasons } = copy;

const call = (
  role: Parameters<typeof liveRoom>[0],
  over: Partial<MeetSettingsSurface> = {},
  settings: Parameters<typeof liveRoom>[1] = {}
) => {
  const { room, updateSettings } = liveRoom(role, settings);
  return {
    updateSettings,
    surface: {
      place: 'call',
      account,
      workspace: member,
      meeting: { id: MEETING, host: role === 'host' },
      call: { room, ai: { data: undefined } },
      ...over,
    } as MeetSettingsSurface,
  };
};
const waiting = (
  host: boolean,
  over: Partial<MeetSettingsSurface> = {}
): MeetSettingsSurface => ({
  place: 'waiting',
  account,
  workspace: member,
  meeting: { id: MEETING, host },
  ...over,
});

beforeEach(() => {
  vi.resetAllMocks();
  stubBrowser();
  audience.mockReturnValue({});
  api.readMeeting.mockResolvedValue({
    settings: { shareNotes: false },
    limits,
  });
  api.readWorkspace.mockResolvedValue({
    roomDefaults: {},
    roomMiraEnabled: true,
    revision: 1,
    updatedAt: null,
  });
  api.workspace.mockResolvedValue({ id: 'ws', name: 'Design' });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const pageTitles = () =>
  within(screen.getAllByRole('navigation')[0] as HTMLElement)
    .getAllByRole('button')
    .map((button) => button.textContent);
const everyPage = MEET_SETTINGS_GROUPS.flatMap(({ pages }) =>
  pages.map((page) => copy.pages[page].title)
);

describe('the same list of pages', () => {
  it.each([
    ['a workspace page', { place: 'workspace', account, workspace: member }],
    ['the waiting screen', waiting(true)],
    ['the call, as host', call('host').surface],
    ['the call, as participant', call('participant').surface],
    ['an ended meeting', { ...waiting(true), place: 'ended' }],
    [
      'a guest in the call',
      call('participant', {
        account: null,
        workspace: { id: 'ws', member: false },
      }).surface,
    ],
  ] as [string, MeetSettingsSurface][])('from %s', (_place, surface) => {
    openSettings(surface, 'joining');
    const titles = pageTitles();
    const shown = titles.filter((title) =>
      everyPage.some((page) => title?.startsWith(page))
    );
    expect(shown.length).toBeGreaterThanOrEqual(everyPage.length);
    for (const page of everyPage)
      expect(titles.some((title) => title?.startsWith(page))).toBe(true);
  });
});

describe('this meeting, in the call', () => {
  it('saves the host’s change over the live connection', async () => {
    const { surface, updateSettings } = call('host');
    openSettings(surface, 'joining');
    fireEvent.click(control(fields.skipLobby));
    await waitFor(() =>
      expect(updateSettings).toHaveBeenCalledExactlyOnceWith({
        skipLobby: true,
      })
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(copy.saved, expect.anything())
    );
    expect(api.readMeeting).not.toHaveBeenCalled();
    expect(api.writeMeeting).not.toHaveBeenCalled();
  });

  it('puts the value back when the room refuses', async () => {
    const { surface, updateSettings } = call('host');
    updateSettings.mockResolvedValue(new Error('permission_denied'));
    openSettings(surface, 'permissions');
    const lock = control(fields.micsLocked);
    fireEvent.click(lock);
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(copy.refused, expect.anything())
    );
    await waitFor(() =>
      expect(lock.getAttribute('aria-checked')).toBe('false')
    );
  });

  it('lets a co-host change permissions but not note sharing', () => {
    const { surface } = call('cohost');
    openSettings(surface, 'permissions');
    expect(isDisabled(control(fields.micsLocked))).toBe(false);
    cleanup();
    openSettings(surface, 'notes');
    const notes = control(fields.shareNotes);
    expect(isDisabled(notes)).toBe(true);
    expect(described(notes)).toContain(reasons.host);
  });

  it.each([
    ['participant', {}],
    ['guest', { account: null, workspace: { id: 'ws', member: false } }],
  ] as [string, Partial<MeetSettingsSurface>][])(
    'shows a %s every value, disabled, with one reason and nothing sent',
    async (_role, over) => {
      const { surface, updateSettings } = call('participant', over, {
        micsLocked: true,
      });
      openSettings(surface, 'permissions');
      const lock = control(fields.micsLocked);
      expect(lock.getAttribute('aria-checked')).toBe('true');
      for (const toggle of screen.getAllByRole('switch')) {
        expect(isDisabled(toggle)).toBe(true);
        expect(described(toggle)).toContain(reasons.host);
      }
      expect(screen.getAllByText(reasons.host)).toHaveLength(1);
      fireEvent.click(lock);
      await act(async () => undefined);
      expect(updateSettings).not.toHaveBeenCalled();
    }
  );

  it('names the plan on settings the host does not have', () => {
    const { surface } = call('host');
    const room = surface.call?.room as NonNullable<
      MeetSettingsSurface['call']
    >['room'];
    Object.assign(room.state, {
      classViewersAvailable: false,
      maxParticipants: undefined,
    });
    openSettings(surface, 'joining');
    const viewers = control(fields.viewersByDefault);
    expect(isDisabled(viewers)).toBe(true);
    expect(described(viewers)).toContain(reasons.plan);
    expect(isDisabled(control(fields.skipLobby))).toBe(false);
  });

  it('shows event mode to staff hosts only', () => {
    const enable = { name: messages.meet.call.guest_join.event_mode_enable };
    const { surface, updateSettings } = call('host');
    openSettings(surface, 'joining');
    fireEvent.click(screen.getByRole('button', enable));
    expect(updateSettings).toHaveBeenCalledWith({ eventMode: true });
    cleanup();

    const other = call('host').surface;
    Object.assign(other.call?.room.state ?? {}, { eventHost: false });
    for (const hidden of [other, call('cohost').surface]) {
      openSettings(hidden, 'joining');
      expect(control(fields.skipLobby)).toBeTruthy();
      expect(screen.queryByRole('button', enable)).toBeNull();
      cleanup();
    }
  });

  it('leaves who gets in and how many to the event in an event room', () => {
    const { surface } = call('host', {
      meeting: { id: MEETING, host: true, eventRoom: true },
    });
    openSettings(surface, 'joining');
    for (const [name, role] of [
      [fields.skipLobby, 'switch'],
      [fields.allowAnonymousGuests, 'switch'],
      [fields.maxParticipants, 'spinbutton'],
    ] as const) {
      expect(isDisabled(control(name, role))).toBe(true);
      expect(described(control(name, role))).toContain(reasons.event);
    }
    expect(isDisabled(control(fields.admissionClosed))).toBe(false);
  });

  it('turns note sharing on through the signed API and waits for the room', async () => {
    const { surface, updateSettings } = call('host');
    const room = surface.call?.room as NonNullable<
      MeetSettingsSurface['call']
    >['room'];
    api.shareNotes.mockImplementation(async () => {
      room.state.settings.shareNotes = true;
      return {};
    });
    openSettings(surface, 'notes');
    fireEvent.click(control(fields.shareNotes));
    await waitFor(() =>
      expect(api.shareNotes).toHaveBeenCalledExactlyOnceWith('ws', MEETING, {
        shareNotes: true,
      })
    );
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(updateSettings).not.toHaveBeenCalled();
  });

  it('keeps scenario-room rules', () => {
    const { surface } = call('host');
    const scenario = (tab: string) =>
      render(
        <ScenarioRoomProvider scenarioRoom scenarioSessionMode="dedicated">
          <Dialog open>
            <MeetSettingsDialog surface={surface} defaultTab={tab} />
          </Dialog>
        </ScenarioRoomProvider>,
        { wrapper: Providers }
      );
    scenario('joining');
    expect(
      screen.queryByRole('switch', { name: fields.publicLinkPreview })
    ).toBeNull();
    cleanup();
    scenario('notes');
    expect(screen.getByText(copy.scenario_notes)).toBeTruthy();
    expect(
      screen.queryByRole('switch', { name: fields.shareNotes })
    ).toBeNull();
    cleanup();
    scenario('room_mira');
    expect(
      screen.getByText(messages.meet.call.mira_proactive_scenario_off)
    ).toBeTruthy();
  });
});

describe('this meeting, without joining', () => {
  it('lets the host read and change it through the settings route', async () => {
    api.writeMeeting.mockResolvedValue({
      settings: { shareNotes: false, skipLobby: true },
      limits,
    });
    openSettings(waiting(true), 'joining');
    const toggle = await screen.findByRole('switch', {
      name: fields.skipLobby,
    });
    fireEvent.click(toggle);
    await waitFor(() =>
      expect(toggle.getAttribute('aria-checked')).toBe('true')
    );
    await waitFor(() =>
      expect(api.writeMeeting).toHaveBeenCalledExactlyOnceWith(MEETING, {
        skipLobby: true,
      })
    );
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(toggle.getAttribute('aria-checked')).toBe('true');
  });

  it('learns from the route that the meeting is an event room', async () => {
    api.readMeeting.mockResolvedValue({
      settings: { shareNotes: false },
      limits,
      eventRoom: true,
    });
    openSettings({ ...waiting(true), place: 'meeting' }, 'joining');
    const toggle = await screen.findByRole('switch', {
      name: fields.skipLobby,
    });
    expect(isDisabled(toggle)).toBe(true);
    expect(described(toggle)).toContain(reasons.event);
    expect(isDisabled(control(fields.publicLinkPreview))).toBe(false);
  });

  it('rolls back a failed change and says so', async () => {
    api.writeMeeting.mockRejectedValue(new Error('offline'));
    openSettings(waiting(true), 'joining');
    const toggle = await screen.findByRole('switch', {
      name: fields.skipLobby,
    });
    fireEvent.click(toggle);
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        copy.save_failed,
        expect.anything()
      )
    );
    expect(toggle.getAttribute('aria-checked')).toBe('false');
  });

  it.each([
    ['a signed-in non-host', {}],
    ['a guest', { account: null, workspace: { id: 'ws', member: false } }],
  ] as [string, Partial<MeetSettingsSurface>][])(
    'tells %s who can change it without asking the server',
    (_role, over) => {
      openSettings(waiting(false, over), 'joining');
      expect(screen.getByText(fields.skipLobby)).toBeTruthy();
      // A value this person may not read is never shown as off.
      expect(
        screen.queryByRole('switch', { name: fields.skipLobby })
      ).toBeNull();
      expect(screen.getAllByText(copy.unknown).length).toBeGreaterThan(0);
      expect(screen.getAllByText(reasons.host)).toHaveLength(1);
      expect(api.readMeeting).not.toHaveBeenCalled();
    }
  );

  it('offers a retry when the settings cannot be read', async () => {
    api.readMeeting.mockRejectedValue(new Error('offline'));
    openSettings(waiting(true), 'joining');
    expect(
      (await screen.findByRole('alert', undefined, { timeout: 4000 }))
        .textContent
    ).toContain(copy.load_failed);
    api.readMeeting.mockResolvedValue({
      settings: { shareNotes: false },
      limits,
    });
    fireEvent.click(screen.getByRole('button', { name: copy.retry }));
    expect(
      await screen.findByRole('switch', { name: fields.skipLobby })
    ).toBeTruthy();
  });

  it('leaves a scenario room, which the route does not serve, to the call', async () => {
    api.readMeeting.mockRejectedValue(
      Object.assign(new Error('not found'), { status: 404 })
    );
    openSettings(waiting(true), 'joining');
    expect(await screen.findByText(reasons.in_meeting)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('new meetings in the workspace', () => {
  const inWorkspace: MeetSettingsSurface = {
    place: 'workspace',
    account,
    workspace: manager,
  };

  it('opens on the defaults for a workspace settings manager', async () => {
    openSettings(inWorkspace);
    expect(
      await screen.findByRole('switch', { name: fields.skipLobby })
    ).toBeTruthy();
    const scope = screen.getByRole('radio', {
      name: 'New meetings in Design',
    });
    expect(scope.getAttribute('aria-checked')).toBe('true');
    expect(
      isDisabled(screen.getByRole('radio', { name: copy.scope.meeting }))
    ).toBe(true);
  });

  it('keeps both of two quick changes, though each save replaces the whole set', async () => {
    let stored = {
      roomDefaults: { saveChat: false } as Record<string, unknown>,
      roomMiraEnabled: true,
      revision: 1,
      updatedAt: null,
    };
    api.readWorkspace.mockImplementation(async () => structuredClone(stored));
    api.writeWorkspace.mockImplementation(async (_ws, next) => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      stored = { ...stored, ...next, revision: stored.revision + 1 };
      return structuredClone(stored);
    });
    openSettings(inWorkspace, 'permissions');
    fireEvent.click(
      await screen.findByRole('switch', { name: fields.micsLocked })
    );
    fireEvent.click(control(fields.camerasLocked));
    await waitFor(() => expect(api.writeWorkspace).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(stored.roomDefaults).toEqual({
        saveChat: false,
        micsLocked: true,
        camerasLocked: true,
      })
    );
    expect(control(fields.micsLocked).getAttribute('aria-checked')).toBe(
      'true'
    );
    expect(control(fields.camerasLocked).getAttribute('aria-checked')).toBe(
      'true'
    );
  });

  it('keeps settings that only a meeting has on the page, with the reason', async () => {
    openSettings(inWorkspace, 'permissions');
    const transport = await screen.findByRole('switch', {
      name: fields.transport,
    });
    expect(isDisabled(transport)).toBe(true);
    expect(described(transport)).toContain(reasons.in_meeting);
  });

  it('tells a member who cannot manage it, without reading the defaults', () => {
    openSettings(
      { ...inWorkspace, workspace: { ...member, canManage: false } },
      'chat'
    );
    const row = screen.getByText(fields.saveChat);
    expect(row).toBeTruthy();
    expect(document.body.textContent).toContain(reasons.manager);
    expect(api.readWorkspace).not.toHaveBeenCalled();
  });

  it('learns from the server that a member in a call cannot manage it', async () => {
    api.readWorkspace.mockRejectedValue(
      Object.assign(new Error('forbidden'), { status: 403 })
    );
    const { surface, updateSettings } = call('host');
    openSettings(surface, 'notes');
    fireEvent.click(screen.getByRole('radio', { name: /New meetings/ }));
    expect(await screen.findByText(reasons.manager)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(updateSettings).not.toHaveBeenCalled();
  });

  it('switches scope in the call without mixing their values', async () => {
    api.readWorkspace.mockResolvedValue({
      roomDefaults: { micsLocked: true },
      roomMiraEnabled: true,
      revision: 2,
      updatedAt: null,
    });
    const { surface } = call('host');
    openSettings(surface, 'permissions');
    expect(control(fields.micsLocked).getAttribute('aria-checked')).toBe(
      'false'
    );
    fireEvent.click(screen.getByRole('radio', { name: /New meetings/ }));
    await waitFor(() =>
      expect(control(fields.micsLocked).getAttribute('aria-checked')).toBe(
        'true'
      )
    );
  });
});

describe('settings only a live room can confirm', () => {
  const personal = { name: fields.personalActivities };

  it('shows personal activities only where the room has live activities', async () => {
    const { surface } = call('host');
    openSettings(surface, 'activities');
    expect(screen.getByRole('switch', personal)).toBeTruthy();
    cleanup();
    for (const elsewhere of [
      waiting(true),
      { place: 'workspace', account, workspace: manager },
    ] as MeetSettingsSurface[]) {
      openSettings(elsewhere, 'activities');
      await screen.findByRole('switch', { name: fields.navigationAutoAccept });
      expect(screen.queryByRole('switch', personal)).toBeNull();
      cleanup();
    }
  });

  it('leaves out what an older realtime Worker does not store', () => {
    const { surface } = call('host');
    Object.assign(surface.call?.room.state ?? {}, {
      settingsFeatures: undefined,
    });
    openSettings(surface, 'activities');
    expect(control(fields.navigationAutoAccept)).toBeTruthy();
    expect(screen.queryByRole('switch', personal)).toBeNull();
    expect(
      screen.queryByRole('switch', { name: fields.joinQrPinned })
    ).toBeNull();
  });
});

it('lists saved recordings after the meeting for someone who may watch them', async () => {
  const ended = (recordings: boolean): MeetSettingsSurface => ({
    ...waiting(false),
    place: 'ended',
    meeting: { id: MEETING, host: false, recordings },
  });
  openSettings(ended(true), 'chat');
  expect(await screen.findByTestId('recording-history')).toBeTruthy();
  cleanup();
  openSettings(ended(false), 'chat');
  expect(screen.getByText(fields.shareRecordings)).toBeTruthy();
  expect(screen.queryByTestId('recording-history')).toBeNull();
});

describe('the Insights page', () => {
  it.each([
    ['a guest', { account: null, workspace: { id: 'ws', member: false } }, 0],
    ['a signed-in participant', {}, 1],
  ] as [string, Partial<MeetSettingsSurface>, number][])(
    'tells %s who sees the report (workspace reads: %s)',
    (_who, over, reads) => {
      const { surface } = call('participant', over);
      openSettings(surface, 'insights');
      expect(screen.getByText(copy.host_only_report)).toBeTruthy();
      expect(audience.mock.calls.filter(([wsId]) => wsId)).toHaveLength(reads);
    }
  );
});

describe('controls', () => {
  it('saves a typed maximum on Enter once and ignores one out of range', async () => {
    const { surface, updateSettings } = call('host');
    openSettings(surface, 'joining');
    const input = control(fields.maxParticipants, 'spinbutton');
    fireEvent.change(input, { target: { value: '25' } });
    expect(updateSettings).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.blur(input);
    await waitFor(() =>
      expect(updateSettings).toHaveBeenCalledExactlyOnceWith({
        maxParticipants: 25,
      })
    );
    fireEvent.change(input, { target: { value: '900' } });
    fireEvent.blur(input);
    await act(async () => undefined);
    expect(updateSettings).toHaveBeenCalledOnce();
  });

  it('gives every input and select a placeholder or a value', () => {
    const { surface } = call('host');
    for (const page of ['joining', 'activities', 'room_mira'] as const) {
      openSettings(surface, page);
      for (const box of screen.queryAllByRole('combobox'))
        expect(box.textContent?.trim()).not.toBe('');
      for (const box of screen.queryAllByRole('spinbutton'))
        expect(box.getAttribute('placeholder')).toBeTruthy();
      cleanup();
    }
  });
});
