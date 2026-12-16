// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type {
  MeetRealtimePresence,
  ProgrammingAccess,
} from '@tuturuuu/realtime/meet';
import { DEFAULT_PROGRAMMING_ACCESS } from '@tuturuuu/realtime/meet';
import { DropdownMenu, DropdownMenuContent } from '@tuturuuu/ui/dropdown-menu';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import {
  coprogrammingAccessKey,
  coprogrammingRoster,
} from '../lib/programming-access-view';
import {
  type meetingProgrammingApi,
  ProgrammingPanel,
} from './programming-panel';

const toast = vi.hoisted(() => ({
  message: vi.fn(),
  error: vi.fn(),
}));
vi.mock('@tuturuuu/ui/sonner', () => ({ toast }));
const workbench = vi.hoisted(() => ({
  calls: [] as Record<string, unknown>[],
}));
vi.mock('next/dynamic', () => ({
  default: () =>
    function Workbench(props: Record<string, unknown>) {
      workbench.calls.push(props);
      const meeting = props.meeting as {
        lead?: ReactNode;
        hint?: string;
        settings?: ReactNode;
        panels: { id: string; label: string; content: ReactNode }[];
      };
      return (
        <div data-testid="workbench">
          {meeting.lead}
          <DropdownMenu open modal={false}>
            <DropdownMenuContent forceMount>
              {meeting.settings}
            </DropdownMenuContent>
          </DropdownMenu>
          {meeting.panels.map((panel) => (
            <section key={panel.id} aria-label={panel.label}>
              {panel.content}
            </section>
          ))}
        </div>
      );
    },
}));
vi.mock('./programming-resource-picker', () => ({
  ProgrammingResourcePicker: () => <div data-testid="picker" />,
}));
afterEach(() => {
  cleanup();
  workbench.calls.length = 0;
  vi.clearAllMocks();
});

const t = messages.meet.coprogramming;
const HOST = '00000000-0000-4000-8000-0000000000d1';
const LEARNER = '00000000-0000-4000-8000-0000000000d2';
const selection = {
  kind: 'playground',
  id: 'project',
  language: 'python',
} as const;

function presence(
  userId: string,
  role: 'host' | 'speaker',
  name: string
): MeetRealtimePresence {
  return {
    userId,
    accountId: userId,
    displayName: name,
    role,
  } as MeetRealtimePresence;
}
const participants = {
  [HOST]: presence(HOST, 'host', 'Host'),
  [LEARNER]: presence(LEARNER, 'speaker', 'Learner'),
};

function api(): typeof meetingProgrammingApi {
  return {
    read: vi.fn(async () => ({
      selection,
      project: { id: 'project', name: 'Demo', language: 'python' },
      endpoint: 'wss://realtime.example.invalid',
      token: 'synthetic',
      role: 'viewer',
      actorId: 'presence',
    })) as never,
    select: vi.fn() as never,
    create: vi.fn() as never,
    run: vi.fn() as never,
    readRun: vi.fn() as never,
    test: vi.fn() as never,
    readTest: vi.fn() as never,
    checkpoint: vi.fn() as never,
    check: vi.fn() as never,
  };
}

function mount({
  self,
  access = DEFAULT_PROGRAMMING_ACCESS,
  accessApi = {
    set: vi.fn(async () => ({ access })),
    request: vi.fn(async () => ({ access })),
  },
}: {
  self: string;
  access?: ProgrammingAccess;
  accessApi?: {
    set: ReturnType<typeof vi.fn>;
    request: ReturnType<typeof vi.fn>;
  };
}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = (
    next: ProgrammingAccess,
    people: Record<string, MeetRealtimePresence> = participants
  ) => (
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <ProgrammingPanel
          meetingId="meeting"
          canManage={self === HOST}
          selection={selection}
          api={api()}
          accessApi={accessApi as never}
          room={{ participants: people, selfUserId: self, access: next }}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  const rendered = render(view(access));
  return {
    accessApi,
    rerender: (
      next: ProgrammingAccess,
      people?: Record<string, MeetRealtimePresence>
    ) => rendered.rerender(view(next, people)),
  };
}

describe('Co-programming access UI', () => {
  it('gives a viewer their role, a raise-hand action and view-only workbench props', async () => {
    const { accessApi } = mount({ self: LEARNER });
    await screen.findByTestId('workbench');
    expect(screen.getByText(t.role_viewer)).toBeTruthy();
    expect(screen.queryByRole('region', { name: t.permissions })).toBeNull();
    const meeting = workbench.calls.at(-1)?.meeting as Record<string, unknown>;
    expect(meeting).toMatchObject({
      canRun: false,
      shareCursor: false,
      followOwner: true,
    });
    expect(workbench.calls.at(-1)?.permissionsKey).toBe('---');
    act(() => screen.getByRole('button', { name: t.raise_hand }).click());
    await waitFor(() =>
      expect(accessApi.request).toHaveBeenCalledWith('meeting', true)
    );
  });

  it('shows the view-only hint when a viewer types', async () => {
    mount({ self: LEARNER });
    await screen.findByTestId('workbench');
    const meeting = workbench.calls.at(-1)?.meeting as {
      onViewOnlyInput: () => void;
    };
    act(() => meeting.onViewOnlyInput());
    expect(workbench.calls.at(-1)?.meeting).toMatchObject({
      hint: t.view_only_hint,
    });
  });

  it('gives a host the Permissions panel and no request button', async () => {
    const { accessApi } = mount({ self: HOST });
    await screen.findByTestId('workbench');
    expect(screen.getByText(t.role_admin)).toBeTruthy();
    const meeting = workbench.calls.at(-1)?.meeting as Record<string, unknown>;
    expect(meeting).toMatchObject({
      canRun: true,
      shareCursor: true,
      followOwner: false,
    });
    expect(screen.queryByRole('button', { name: t.raise_hand })).toBeNull();
    expect(screen.getByRole('region', { name: t.permissions })).toBeTruthy();
    const everyone = await screen.findByRole('switch', {
      name: t.everyone_edit,
    });
    fireEvent.click(everyone);
    await waitFor(() =>
      expect(accessApi.set).toHaveBeenCalledWith('meeting', {
        everyoneEdit: true,
      })
    );
    fireEvent.click(
      screen.getByRole('switch', {
        name: t.run_named.replace('{name}', 'Learner'),
      })
    );
    await waitFor(() =>
      expect(accessApi.set).toHaveBeenCalledWith('meeting', {
        key: LEARNER,
        run: true,
      })
    );
    fireEvent.click(screen.getByRole('button', { name: t.take_back }));
    await waitFor(() =>
      expect(accessApi.set).toHaveBeenCalledWith('meeting', { takeBack: true })
    );
  });

  it('keeps text size, following and the roster in the menu', async () => {
    window.localStorage.clear();
    mount({ self: LEARNER });
    await screen.findByTestId('workbench');
    expect(
      screen.getByRole('region', { name: '1 editing · 2 here' }).textContent
    ).toContain('Learner');
    const meeting = () =>
      workbench.calls.at(-1)!.meeting as {
        fontSize: number;
        followOwner: boolean;
        presenceShown: boolean;
      };
    expect(meeting().presenceShown).toBe(true);
    expect(meeting().fontSize).toBe(13);
    fireEvent.click(screen.getByRole('menuitem', { name: t.font_larger }));
    await waitFor(() => expect(meeting().fontSize).toBe(14));
    fireEvent.click(
      screen.getByRole('menuitemcheckbox', { name: t.follow_host })
    );
    await waitFor(() => expect(meeting().followOwner).toBe(false));
    window.localStorage.clear();
  });

  it('applies a live grant: the learner becomes an editor and rejoins', async () => {
    const { rerender } = mount({ self: LEARNER });
    await screen.findByTestId('workbench');
    rerender({
      ...DEFAULT_PROGRAMMING_ACCESS,
      editors: [LEARNER],
      revision: 1,
    });
    await waitFor(() => expect(screen.getByText(t.role_editor)).toBeTruthy());
    expect(workbench.calls.at(-1)?.permissionsKey).toBe('e-c');
    expect(toast.message).toHaveBeenCalledWith(t.granted_toast);
    expect(toast.message).toHaveBeenCalledTimes(1);
    // A new editor stops following so the host's cursor does not move them.
    await waitFor(() =>
      expect(
        (workbench.calls.at(-1)!.meeting as { followOwner: boolean })
          .followOwner
      ).toBe(false)
    );
  });

  it('does not toast on mount, and stops following on local input', async () => {
    mount({ self: LEARNER });
    await screen.findByTestId('workbench');
    expect(toast.message).not.toHaveBeenCalled();
    const meeting = workbench.calls.at(-1)?.meeting as {
      followOwner: boolean;
      onFollowExit: () => void;
    };
    expect(meeting.followOwner).toBe(true);
    act(() => meeting.onFollowExit());
    await waitFor(() =>
      expect(
        (workbench.calls.at(-1)!.meeting as { followOwner: boolean })
          .followOwner
      ).toBe(false)
    );
  });

  it('toasts a re-raised hand again after it was lowered', async () => {
    const { rerender } = mount({ self: HOST });
    await screen.findByTestId('workbench');
    const raised = {
      ...DEFAULT_PROGRAMMING_ACCESS,
      requests: [{ key: LEARNER, name: 'Learner', at: 1 }],
      revision: 1,
    };
    rerender(raised);
    await waitFor(() => expect(toast.message).toHaveBeenCalledTimes(1));
    rerender({ ...DEFAULT_PROGRAMMING_ACCESS, revision: 2 });
    rerender({ ...raised, revision: 3 });
    await waitFor(() => expect(toast.message).toHaveBeenCalledTimes(2));
  });

  it('announces a raised hand to the host with approve and deny', async () => {
    const { accessApi, rerender } = mount({ self: HOST });
    await screen.findByTestId('workbench');
    rerender({
      ...DEFAULT_PROGRAMMING_ACCESS,
      requests: [{ key: LEARNER, name: 'Learner', at: 1 }],
      revision: 1,
    });
    await waitFor(() => expect(toast.message).toHaveBeenCalledTimes(1));
    const options = toast.message.mock.calls[0]?.[1] as {
      action: { onClick: () => void };
      cancel: { onClick: () => void };
    };
    act(() => options.action.onClick());
    await waitFor(() =>
      expect(accessApi.set).toHaveBeenCalledWith('meeting', {
        request: { key: LEARNER, approve: true },
      })
    );
  });
});

describe('roster rules', () => {
  it('orders admins first and mirrors the room rule', () => {
    const people = coprogrammingRoster(
      participants,
      { ...DEFAULT_PROGRAMMING_ACCESS, runners: [LEARNER] },
      LEARNER
    );
    expect(
      people.map((person) => [person.name, person.edit, person.run])
    ).toEqual([
      ['Host', true, true],
      ['Learner', false, true],
    ]);
    expect(people[1]?.self).toBe(true);
    expect(
      coprogrammingAccessKey({ edit: true, run: false, cursors: true })
    ).toBe('e-c');
  });
});

describe('Co-programming co-host changes', () => {
  const COHOST = '00000000-0000-4000-8000-0000000000d3';
  const cohost = (roomAdmin: boolean) => ({
    ...participants,
    [COHOST]: {
      ...presence(COHOST, 'speaker', 'Co-host'),
      roomAdmin,
    } as MeetRealtimePresence,
  });

  it('re-checks a co-host who stays after losing admin', async () => {
    const { accessApi, rerender } = mount({ self: HOST });
    rerender(DEFAULT_PROGRAMMING_ACCESS, cohost(true));
    rerender(DEFAULT_PROGRAMMING_ACCESS, cohost(false));
    await waitFor(() =>
      expect(accessApi.set).toHaveBeenCalledWith('meeting', {
        revokeSync: COHOST,
      })
    );
  });

  it('does not treat a co-host leaving as a demotion', async () => {
    const { accessApi, rerender } = mount({ self: HOST });
    rerender(DEFAULT_PROGRAMMING_ACCESS, cohost(true));
    rerender(DEFAULT_PROGRAMMING_ACCESS, participants);
    await act(async () => undefined);
    expect(accessApi.set).not.toHaveBeenCalled();
  });
});
