// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { InternalApiError } from '@tuturuuu/internal-api';
import type { RunnerAvailability } from '@tuturuuu/programming-ui';
import { PLAYGROUND_LANGUAGES } from '@tuturuuu/types/primitives/playgrounds';
import { toast } from '@tuturuuu/ui/sonner';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import {
  PLAYGROUND_PROJECT_LIMIT,
  PROGRAMMING_HOST_ACCESS_REQUIRED,
} from '../lib/programming-access-codes';
import { PROGRAMMING_LANGUAGE_LABELS } from './programming-languages';
import {
  type meetingProgrammingApi,
  ProgrammingPanel,
} from './programming-panel';

const workbench = vi.hoisted(() => ({
  calls: [] as Record<string, unknown>[],
}));
vi.mock('next/dynamic', () => ({
  default: () =>
    function Workbench(props: Record<string, unknown>) {
      workbench.calls.push(props);
      return <div data-testid="workbench" />;
    },
}));
vi.mock('./programming-resource-picker', () => ({
  ProgrammingResourcePicker: () => <div data-testid="picker" />,
}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  workbench.calls.length = 0;
  window.sessionStorage.clear();
});
const t = messages.programmingPlayground;
const collabT = messages.meet.collaboration;
const selection = {
  kind: 'playground',
  id: 'project',
  language: 'python',
} as const;
function api(
  active: boolean,
  current: {
    kind: 'playground' | 'problem';
    id: string;
    language: string;
  } = selection
): typeof meetingProgrammingApi {
  let isActive = active;
  let activeSelection = current;
  const read = vi.fn(async () =>
    isActive
      ? {
          selection: activeSelection,
          project: {
            id: activeSelection.id,
            name: 'Demo',
            language: activeSelection.language,
          },
          endpoint: 'wss://realtime.example.invalid',
          token: 'synthetic',
          role: 'owner',
          actorId: 'host',
        }
      : { selection: null }
  );
  const ensure = vi.fn(
    async (_meetingId: string, body?: { language?: string }) => {
      isActive = true;
      activeSelection = {
        kind: 'playground',
        id: 'ensured-project',
        language: body?.language ?? 'python',
      };
      return { selection: activeSelection, reused: false };
    }
  );
  return {
    read: read as never,
    select: vi.fn(async () => ({ ok: true })) as never,
    create: vi.fn(async () => ({ id: 'created' })) as never,
    ensure: ensure as never,
    run: vi.fn() as never,
    readRun: vi.fn() as never,
    test: vi.fn() as never,
    readTest: vi.fn() as never,
    checkpoint: vi.fn() as never,
    check: vi.fn(async () => ({
      requestId: 'request',
      diagnostics: [],
      truncated: false,
      durationMs: 1,
    })) as never,
  };
}
function mount(props: {
  canManage: boolean;
  active: boolean;
  client?: typeof meetingProgrammingApi;
  current?: { kind: 'playground' | 'problem'; id: string; language: string };
}) {
  const current = props.current ?? selection;
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <NextIntlClientProvider locale="en" messages={messages}>
        <ProgrammingPanel
          meetingId="meeting"
          wsId="ws"
          accountId="host"
          canManage={props.canManage}
          selection={props.active ? (current as typeof selection) : null}
          api={props.client ?? api(props.active, current)}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

it('auto-ensures a playground for hosts without showing a blocking setup dialog', async () => {
  const client = api(false);
  mount({ canManage: true, active: false, client });
  await screen.findByTestId('workbench');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(client.ensure).toHaveBeenCalledWith('meeting', {
    name: 'Python playground',
    language: 'python',
  });
  expect(workbench.calls.at(-1)?.projectId).toBe('ensured-project');
});

it('falls back to the setup dialog when auto-ensure fails and creates a playground on Open', async () => {
  const client = api(false);
  vi.mocked(client.ensure!).mockRejectedValueOnce(new Error('offline'));
  mount({ canManage: true, active: false, client });
  const trigger = await screen.findByRole('button', { name: t.openTitle });
  act(() => trigger.click());
  const dialog = await screen.findByRole('dialog', { name: t.openTitle });
  expect(dialog).toBeTruthy();
  const openInDialog = screen.getByRole('button', { name: t.open });
  act(() => openInDialog.click());
  await waitFor(() =>
    expect(client.create).toHaveBeenCalledWith('meeting', {
      name: 'Python playground',
      empty: false,
      language: 'python',
    })
  );
  await waitFor(() =>
    expect(client.select).toHaveBeenCalledWith('meeting', {
      kind: 'playground',
      id: 'created',
      language: 'python',
    })
  );
});

it('tells participants to wait for the host instead of showing controls', async () => {
  mount({ canManage: false, active: false });
  expect((await screen.findByText(t.chooseResource)).getAttribute('role')).toBe(
    'status'
  );
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
});

it('keeps the dialog closed once a resource is open and moves host actions into the workbench menu', async () => {
  const client = api(true);
  mount({ canManage: true, active: true, client });
  await screen.findByTestId('workbench');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByRole('combobox')).toBeNull();
  await waitFor(() => expect(workbench.calls.length).toBeGreaterThan(0));
  const props = workbench.calls.at(-1)!;
  expect(props.projectId).toBe('project');
  expect(props.roomKey).toBe('meeting:meeting:project:python');
  const actions = props.actions as {
    id: string;
    label: string;
    destructive?: boolean;
    onSelect: () => void;
  }[];
  expect(actions.map((action) => [action.id, action.label])).toEqual([
    ['new-playground', collabT.programming_start_fresh],
    ['change-resource', t.changeResource],
    ['close-room', t.close],
  ]);
  expect(actions[2]?.destructive).toBe(true);
  act(() => actions[0]!.onSelect());
  // Resetting to starter code asks first; nothing is created until confirmed.
  const confirm = await screen.findByRole('alertdialog', {
    name: messages.meet.coprogramming.reset_title,
  });
  expect(client.create).not.toHaveBeenCalled();
  act(() =>
    screen
      .getByRole('button', { name: messages.meet.coprogramming.reset_confirm })
      .click()
  );
  expect(confirm).toBeTruthy();
  await waitFor(() =>
    expect(client.create).toHaveBeenCalledWith('meeting', {
      name: 'Python playground',
      empty: false,
      language: 'python',
    })
  );
});

it('gives participants no host actions and no language switch', async () => {
  mount({ canManage: false, active: true });
  await screen.findByTestId('workbench');
  await waitFor(() => expect(workbench.calls.length).toBeGreaterThan(0));
  expect(workbench.calls.at(-1)!.actions).toEqual([]);
  expect(
    (workbench.calls.at(-1)!.meeting as { onRuntime?: unknown }).onRuntime
  ).toBeUndefined();
});

it('switches a playground language by opening a new templated playground', async () => {
  const client = api(true);
  mount({ canManage: true, active: true, client });
  await waitFor(() => expect(workbench.calls.length).toBeGreaterThan(0));
  const meeting = workbench.calls.at(-1)!.meeting as {
    onRuntime: (language: string) => void;
  };
  act(() => meeting.onRuntime('typescript'));
  await waitFor(() =>
    expect(client.create).toHaveBeenCalledWith('meeting', {
      name: 'TypeScript playground',
      empty: false,
      language: 'typescript',
    })
  );
  expect(client.select).toHaveBeenCalledWith('meeting', {
    kind: 'playground',
    id: 'created',
    language: 'typescript',
  });
});

// Every runtime the picker offers, including those behind "More".
it.each(PLAYGROUND_LANGUAGES.filter((language) => language !== 'python'))(
  'switches a playground to %s and selects it for the room',
  async (language) => {
    const error = vi.spyOn(toast, 'error').mockReturnValue('toast');
    const client = api(true);
    mount({ canManage: true, active: true, client });
    await waitFor(() => expect(workbench.calls.length).toBeGreaterThan(0));
    const meeting = workbench.calls.at(-1)!.meeting as {
      onRuntime: (language: string) => void;
    };
    act(() => meeting.onRuntime(language));
    await waitFor(() =>
      expect(client.select).toHaveBeenCalledWith('meeting', {
        kind: 'playground',
        id: 'created',
        language,
      })
    );
    expect(client.create).toHaveBeenCalledWith('meeting', {
      name: `${PROGRAMMING_LANGUAGE_LABELS[language]} playground`,
      empty: false,
      language,
    });
    expect(error).not.toHaveBeenCalled();
  }
);

it.each([
  [PLAYGROUND_PROJECT_LIMIT, t.switchFailedLimit],
  [PROGRAMMING_HOST_ACCESS_REQUIRED, t.accessHostOwnRequired],
  [undefined, t.switchFailed],
])(
  'names the check that refused a switch in a toast (%s)',
  async (code, text) => {
    const error = vi.spyOn(toast, 'error').mockReturnValue('toast');
    const client = api(true);
    (client.create as ReturnType<typeof vi.fn>).mockRejectedValue(
      new InternalApiError('refused', code ? 409 : 500, code)
    );
    mount({ canManage: true, active: true, client });
    await waitFor(() => expect(workbench.calls.length).toBeGreaterThan(0));
    const meeting = workbench.calls.at(-1)!.meeting as {
      onRuntime: (language: string) => void;
    };
    act(() => meeting.onRuntime('cpp'));
    await waitFor(() => expect(error).toHaveBeenCalledWith(text));
    expect(client.select).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByTestId('workbench')).toBeTruthy();
  }
);

it('names the check that refused Start fresh in a toast', async () => {
  const error = vi.spyOn(toast, 'error').mockReturnValue('toast');
  const client = api(true);
  (client.create as ReturnType<typeof vi.fn>).mockRejectedValue(
    new InternalApiError('refused', 409, PLAYGROUND_PROJECT_LIMIT)
  );
  mount({ canManage: true, active: true, client });
  await waitFor(() => expect(workbench.calls.length).toBeGreaterThan(0));
  const actions = workbench.calls.at(-1)!.actions as {
    id: string;
    onSelect: () => void;
  }[];
  act(() =>
    actions.find((action) => action.id === 'new-playground')!.onSelect()
  );
  act(() =>
    screen
      .getByRole('button', { name: messages.meet.coprogramming.reset_confirm })
      .click()
  );
  await waitFor(() => expect(error).toHaveBeenCalledWith(t.switchFailedLimit));
  // Change resource opens a fresh dialog, without the refused Start fresh.
  const latestActions = () =>
    workbench.calls.at(-1)!.actions as {
      id: string;
      onSelect: () => void;
      disabled?: boolean;
    }[];
  await waitFor(() =>
    expect(
      latestActions().find((action) => action.id === 'new-playground')!.disabled
    ).toBe(false)
  );
  const latest = latestActions();
  act(() =>
    latest.find((action) => action.id === 'change-resource')!.onSelect()
  );
  await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());
  expect(screen.queryByText(t.openFailed)).toBeNull();
});

async function openFallbackSetup(client: typeof meetingProgrammingApi) {
  vi.mocked(client.ensure!).mockRejectedValueOnce(new Error('offline'));
  mount({ canManage: true, active: false, client });
  const trigger = await screen.findByRole('button', { name: t.openTitle });
  act(() => trigger.click());
  await screen.findByRole('dialog', { name: t.openTitle });
  act(() => screen.getByRole('button', { name: t.open }).click());
}

it('shows a refused create in the open setup dialog, not a toast', async () => {
  const error = vi.spyOn(toast, 'error').mockReturnValue('toast');
  const client = api(false);
  (client.create as ReturnType<typeof vi.fn>).mockRejectedValue(
    new InternalApiError('refused', 409, PLAYGROUND_PROJECT_LIMIT)
  );
  await openFallbackSetup(client);
  expect(await screen.findByText(t.openFailed)).toBeTruthy();
  expect(error).not.toHaveBeenCalled();
});

it('toasts a create refused after its setup dialog closed', async () => {
  const error = vi.spyOn(toast, 'error').mockReturnValue('toast');
  const client = api(false);
  let refuse: (reason: unknown) => void = () => undefined;
  (client.create as ReturnType<typeof vi.fn>).mockReturnValue(
    new Promise((_, reject) => {
      refuse = reject;
    })
  );
  await openFallbackSetup(client);
  await waitFor(() => expect(client.create).toHaveBeenCalled());
  // The dialog shows the create as pending before it closes.
  await waitFor(() =>
    expect(
      (screen.getByRole('button', { name: t.open }) as HTMLButtonElement)
        .disabled
    ).toBe(true)
  );
  act(() => screen.getByRole('button', { name: t.cancel }).click());
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await act(async () => {
    refuse(new InternalApiError('refused', 409, PLAYGROUND_PROJECT_LIMIT));
  });
  await waitFor(() => expect(error).toHaveBeenCalledWith(t.switchFailedLimit));
});

it('opens setup without an earlier failed close', async () => {
  const client = api(true);
  let refuse: (reason: unknown) => void = () => undefined;
  (client.select as ReturnType<typeof vi.fn>).mockReturnValueOnce(
    new Promise((_, reject) => {
      refuse = reject;
    })
  );
  mount({ canManage: true, active: true, client });
  await waitFor(() => expect(workbench.calls.length).toBeGreaterThan(0));
  type Action = { id: string; onSelect: () => void; disabled?: boolean };
  const closeRoom = () =>
    (workbench.calls.at(-1)!.actions as Action[]).find(
      (action) => action.id === 'close-room'
    )!;
  act(() => closeRoom().onSelect());
  await waitFor(() => expect(closeRoom().disabled).toBe(true));
  await act(async () => {
    refuse(new Error('offline'));
  });
  await waitFor(() => expect(closeRoom().disabled).toBe(false));
  act(() =>
    (workbench.calls.at(-1)!.actions as Action[])
      .find((action) => action.id === 'change-resource')!
      .onSelect()
  );
  await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());
  expect(screen.queryByText(t.openFailed)).toBeNull();
});

it('reopens the playground this room already used for a language', async () => {
  window.sessionStorage.setItem(
    'meet.programming.playgrounds:meeting',
    JSON.stringify({ typescript: 'earlier' })
  );
  const client = api(true);
  mount({ canManage: true, active: true, client });
  await waitFor(() => expect(workbench.calls.length).toBeGreaterThan(0));
  const meeting = workbench.calls.at(-1)!.meeting as {
    onRuntime: (language: string) => void;
  };
  act(() => meeting.onRuntime('typescript'));
  await waitFor(() =>
    expect(client.select).toHaveBeenCalledWith('meeting', {
      kind: 'playground',
      id: 'earlier',
      language: 'typescript',
    })
  );
  expect(client.create).not.toHaveBeenCalled();
  expect(
    JSON.parse(
      window.sessionStorage.getItem('meet.programming.playgrounds:meeting')!
    )
  ).toEqual({ typescript: 'earlier', python: 'project' });
});

it('switches a problem language in place without creating a playground', async () => {
  const problem = {
    kind: 'problem',
    id: 'problem',
    language: 'python',
  } as const;
  const client = api(true, problem);
  mount({ canManage: true, active: true, client, current: problem });
  await waitFor(() => expect(workbench.calls.length).toBeGreaterThan(0));
  const meeting = workbench.calls.at(-1)!.meeting as {
    onRuntime: (language: string) => void;
  };
  act(() => meeting.onRuntime('javascript'));
  await waitFor(() =>
    expect(client.select).toHaveBeenCalledWith('meeting', {
      ...problem,
      language: 'javascript',
    })
  );
  expect(client.create).not.toHaveBeenCalled();
});

it('wires matching room presence and host actions to the workbench', async () => {
  const client = {
    ...api(true),
    readMira: vi.fn().mockResolvedValue({
      selection,
      voiceDraft: null,
      miraPresence: {
        active: true,
        source: 'live',
        filePath: 'solution.py',
        updatedAt: 1,
      },
    }),
    changeMira: vi.fn().mockResolvedValue({ ok: true }),
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <ProgrammingPanel
          meetingId="meeting"
          canManage
          selection={selection}
          api={client}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  await waitFor(() => {
    expect(workbench.calls.at(-1)?.meeting).toMatchObject({
      mira: { manage: true, presence: { filePath: 'solution.py' } },
      // Without the call's room, as on the native route, no frame shows who is here.
      presenceShown: false,
    });
  });
  const action = { action: 'resolve', id: 'fixture', decision: 'dismissed' };
  const meeting = workbench.calls.at(-1)!.meeting as {
    mira: { onAction: (data: unknown) => void };
  };
  meeting.mira.onAction(action);
  await waitFor(() =>
    expect(client.changeMira).toHaveBeenCalledWith('meeting', selection, action)
  );
});

it('keeps a runner refusal scoped to its language until a run starts again', async () => {
  let current: NonNullable<Parameters<typeof meetingProgrammingApi.select>[1]> =
    {
      ...selection,
    };
  const client = api(true);
  const read = client.read as unknown as ReturnType<typeof vi.fn>;
  const room = await read('meeting');
  read.mockImplementation(async () => ({
    ...room,
    selection: current,
    project: { ...room.project, id: current.id, language: current.language },
  }));
  vi.mocked(client.select).mockImplementation(async (_meetingId, next) => {
    if (next) current = next;
    return { selection: next };
  });
  mount({ canManage: true, active: true, client });
  await waitFor(() => expect(workbench.calls.length).toBeGreaterThan(0));
  const meeting = () =>
    workbench.calls.at(-1)!.meeting as {
      runnerAvailability: RunnerAvailability;
      onRunnerAvailability: (value: RunnerAvailability) => void;
      onRuntime: (language: string) => void;
      runtimePending: boolean;
    };
  expect(meeting().runnerAvailability).toBe('ready');
  act(() => meeting().onRunnerAvailability('not_configured'));
  await waitFor(() =>
    expect(meeting().runnerAvailability).toBe('not_configured')
  );
  // The switch opens another playground, so the workbench remounts under a new key.
  act(() => meeting().onRuntime('typescript'));
  await waitFor(() => {
    expect(workbench.calls.at(-1)?.roomKey).toBe(
      'meeting:meeting:created:typescript'
    );
    expect(meeting().runtimePending).toBe(false);
  });
  expect(meeting().runnerAvailability).toBe('ready');

  act(() => meeting().onRuntime('python'));
  await waitFor(() =>
    expect(workbench.calls.at(-1)?.roomKey).toBe(
      'meeting:meeting:project:python'
    )
  );
  expect(meeting().runnerAvailability).toBe('not_configured');
  act(() => meeting().onRunnerAvailability('ready'));
  expect(meeting().runnerAvailability).toBe('ready');
});

it('binds compiler checks to this meeting and leaves them out without a checker', async () => {
  const client = api(true);
  mount({ canManage: true, active: true, client });
  await waitFor(() => expect(workbench.calls.length).toBeGreaterThan(0));
  const check = (
    workbench.calls.at(-1)!.meeting as {
      check?: (payload: unknown, signal: AbortSignal) => Promise<unknown>;
    }
  ).check!;
  const signal = new AbortController().signal;
  const payload = { requestId: 'r', language: 'c', files: [] };
  await check(payload, signal);
  expect(client.check).toHaveBeenCalledWith('meeting', payload, signal);
  cleanup();
  workbench.calls.length = 0;
  const { check: _, ...withoutCheck } = api(true);
  mount({ canManage: true, active: true, client: withoutCheck as never });
  await waitFor(() => expect(workbench.calls.length).toBeGreaterThan(0));
  expect(
    (workbench.calls.at(-1)!.meeting as { check?: unknown }).check
  ).toBeUndefined();
});
