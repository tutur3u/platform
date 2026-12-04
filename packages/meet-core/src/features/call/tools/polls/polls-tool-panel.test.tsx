// @vitest-environment jsdom
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { PollsView } from '@tuturuuu/realtime/meet/room-polls';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import en from '../../../../../../../apps/meet/messages/en.json';
import {
  ActivityStopProvider,
  ActivityStopScope,
  useActivityStopControl,
} from '../../stage-layout/activity-stop';
import { PaneCloseMenu } from '../../stage-layout/pane-close-menu';
import { MeetToolProvider } from '../context';
import { PollsToolPanel } from './polls-tool-panel';

// jsdom has no ResizeObserver; the Radix switch measures itself with one.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const send = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: Object.assign(vi.fn(), {
    error: toastError,
    success: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  }),
}));
const view = vi.hoisted(() => ({ current: null as PollsView | null }));
const fetchView = vi.hoisted(() => vi.fn());
vi.mock('../../lib/polls-client', () => ({
  sendPollAction: send,
  fetchPolls: fetchView,
  pollFenceSeq: () => 0,
  fencePollRead: (_meeting: string, _started: number, read: unknown) => read,
  pollsKey: () => ['polls'],
  notifyPollMutation: () => {},
  pollExportUrl: (_meeting: string, _poll: string, format: string) =>
    `/polls?format=${format}`,
  // With no view the list fails to load, as when the server is unreachable.
  useCallPolls: () =>
    useQuery({
      queryKey: ['polls'],
      queryFn: async () => {
        if (!view.current) throw new Error('offline');
        return view.current;
      },
      initialData: view.current ?? undefined,
      retry: false,
    }),
}));

const activePoll = {
  id: 'poll-1',
  kind: 'poll',
  status: 'active',
  type: 'single_choice',
  options: [
    { id: 'choice-a', label: 'First' },
    { id: 'choice-b', label: 'Second' },
  ],
  anonymous: false,
  question: 'Which works best?',
  resultsVisible: false,
  myResponse: null,
  results: null,
} satisfies PollsView['polls'][number];

function renderPanel(data: PollsView) {
  view.current = data;
  const close = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      <QueryClientProvider client={new QueryClient()}>
        <MeetToolProvider
          value={{
            meetingId: 'meeting',
            accountId: 'person',
            requiresAccount: false,
            canManage: data.canManage,
            enabled: true,
            close,
          }}
        >
          <PollsToolPanel />
        </MeetToolProvider>
      </QueryClientProvider>
    </NextIntlClientProvider>
  );
  return { close };
}

afterEach(() => {
  cleanup();
  send.mockReset();
  toastError.mockReset();
});

beforeEach(() => {
  fetchView.mockReset();
  fetchView.mockImplementation(async () => view.current);
});

it('lets a host start a poll in one step', async () => {
  send
    .mockResolvedValueOnce({ pollId: '00000000-0000-4000-8000-000000000001' })
    .mockResolvedValueOnce({});
  renderPanel({ canManage: true, polls: [] } as unknown as PollsView);

  fireEvent.click(screen.getByRole('button', { name: 'New poll' }));
  fireEvent.change(screen.getByLabelText('Question'), {
    target: { value: 'Lunch?' },
  });
  fireEvent.change(screen.getByLabelText('Choice 1'), {
    target: { value: 'Pho' },
  });
  fireEvent.change(screen.getByLabelText('Choice 2'), {
    target: { value: 'Banh mi' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Start poll' }));

  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect(send).toHaveBeenNthCalledWith(1, 'meeting', {
    action: 'create',
    anonymous: false,
    definition: {
      type: 'single_choice',
      question: 'Lunch?',
      options: ['Pho', 'Banh mi'],
    },
  });
  expect(send).toHaveBeenNthCalledWith(2, 'meeting', {
    action: 'launch',
    pollId: '00000000-0000-4000-8000-000000000001',
  });
});

it('adds and removes choices with labelled controls', () => {
  renderPanel({ canManage: true, polls: [] } as unknown as PollsView);
  fireEvent.click(screen.getByRole('button', { name: 'New poll' }));
  fireEvent.click(screen.getByRole('button', { name: 'Add choice' }));
  expect(screen.getByLabelText('Choice 3')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Remove choice 3' }));
  expect(screen.queryByLabelText('Choice 3')).toBeNull();
});

it('lets a participant vote on an active poll', async () => {
  send.mockResolvedValueOnce({});
  renderPanel({ canManage: false, polls: [activePoll] } as PollsView);

  expect(screen.queryByRole('button', { name: 'New poll' })).toBeNull();
  expect(screen.getByText('Results hidden')).toBeTruthy();
  const submit = screen.getByRole('button', { name: 'Submit response' });
  expect((submit as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByLabelText('Second'));
  fireEvent.click(submit);

  await waitFor(() =>
    expect(send).toHaveBeenCalledWith('meeting', {
      action: 'vote',
      pollId: 'poll-1',
      response: { type: 'single_choice', optionId: 'choice-b' },
    })
  );
});

it('closes from the panel header', () => {
  const { close } = renderPanel({
    canManage: false,
    polls: [],
  } as unknown as PollsView);
  fireEvent.click(screen.getByRole('button', { name: 'Close polls panel' }));
  expect(close).toHaveBeenCalled();
});

it('requests a multiple-choice Mira draft and retains the topic if no draft is created', async () => {
  send.mockResolvedValue({ fallback: true });
  renderPanel({ canManage: true, polls: [] });
  fireEvent.click(screen.getByRole('button', { name: 'Draft with Mira' }));
  fireEvent.click(screen.getByRole('radio', { name: 'Multiple choice' }));
  const topic = screen.getByRole('textbox');
  fireEvent.change(topic, { target: { value: 'Lunch ideas' } });
  fireEvent.click(screen.getByRole('button', { name: 'Draft with Mira' }));
  await screen.findByText(en.meet.call.polls.draft_retry);
  expect(send).toHaveBeenCalledExactlyOnceWith('meeting', {
    action: 'mira_draft',
    prompt: 'Lunch ideas',
    format: { type: 'multiple_choice', maxChoices: 2 },
    anonymous: false,
    locale: 'en',
  });
  expect(topic).toHaveProperty('value', 'Lunch ideas');
});

it('limits a multiple-choice ballot and submits selected IDs', async () => {
  send.mockResolvedValue({});
  renderPanel({
    canManage: false,
    polls: [
      {
        ...activePoll,
        type: 'multiple_choice',
        maxChoices: 2,
        options: [...activePoll.options, { id: 'choice-c', label: 'Third' }],
      },
    ],
  });
  expect(within(screen.getByRole('article')).queryByRole('radio')).toBeNull();
  for (const name of ['First', 'Second'])
    fireEvent.click(screen.getByRole('checkbox', { name }));
  expect(screen.getByRole('checkbox', { name: 'Third' })).toHaveProperty(
    'disabled',
    true
  );
  fireEvent.click(screen.getByRole('checkbox', { name: 'First' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Third' }));
  fireEvent.click(screen.getByRole('button', { name: 'Submit response' }));
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith('meeting', {
      action: 'vote',
      pollId: activePoll.id,
      response: {
        type: 'multiple_choice',
        optionIds: ['choice-b', 'choice-c'],
      },
    })
  );
});

it('edits a saved draft’s format and reopens a separate closed poll', async () => {
  send.mockResolvedValue({});
  renderPanel({
    canManage: true,
    polls: [
      { ...activePoll, status: 'draft' },
      { ...activePoll, id: 'closed', status: 'closed' },
    ],
  });
  fireEvent.click(
    screen.getByRole('button', { name: en.meet.call.polls.edit_draft })
  );
  expect(screen.getByLabelText('Choice 1')).toHaveProperty('value', 'First');
  fireEvent.click(screen.getByRole('radio', { name: 'Multiple choice' }));
  fireEvent.click(
    screen.getByRole('button', { name: en.meet.call.polls.save_draft })
  );
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith('meeting', {
      action: 'edit',
      pollId: activePoll.id,
      definition: {
        type: 'multiple_choice',
        question: activePoll.question,
        options: ['First', 'Second'],
        maxChoices: 2,
      },
      anonymous: false,
    })
  );
  await screen.findByRole('button', { name: en.meet.call.polls.edit_draft });
  // Ended polls leave the Active list; All still shows them.
  fireEvent.click(screen.getByRole('radio', { name: /^All,/ }));
  fireEvent.click(
    await screen.findByRole('button', { name: en.meet.call.polls.reopen })
  );
  await waitFor(() =>
    expect(send).toHaveBeenLastCalledWith('meeting', {
      action: 'reopen',
      pollId: 'closed',
    })
  );
});

function StagePaneClose({ solo = false }: { solo?: boolean }) {
  const control = useActivityStopControl('tool:polls', 'Polls');
  return (
    <PaneCloseMenu
      title="Polls"
      solo={solo}
      onClose={() => {}}
      onCloseForEveryone={() => {}}
      onStopAndClose={solo ? control.closeAlone : control.stopAndClose}
      stopping={control.stopping}
    />
  );
}

function renderStage(
  onCloseForEveryone: () => Promise<boolean>,
  { solo = false }: { solo?: boolean } = {}
) {
  const client = new QueryClient();
  const stage = (panel: boolean) => (
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      <QueryClientProvider client={client}>
        <ActivityStopProvider onCloseForEveryone={onCloseForEveryone}>
          <StagePaneClose solo={solo} />
          <ActivityStopScope activityId="tool:polls">
            <MeetToolProvider
              value={{
                meetingId: 'meeting',
                accountId: 'person',
                requiresAccount: false,
                canManage: true,
                enabled: true,
                close: () => {},
              }}
            >
              {panel && <PollsToolPanel />}
            </MeetToolProvider>
          </ActivityStopScope>
        </ActivityStopProvider>
      </QueryClientProvider>
    </NextIntlClientProvider>
  );
  const { rerender } = render(stage(true));
  return { client, showPanel: (panel: boolean) => rerender(stage(panel)) };
}

async function stopAndClose() {
  fireEvent.keyDown(screen.getByRole('button', { name: 'Close Polls' }), {
    key: 'Enter',
  });
  fireEvent.click(
    await screen.findByRole('menuitem', { name: 'Stop and close for everyone' })
  );
}

const closedPoll = { ...activePoll, status: 'closed' as const };

/** Waits until a launch is under way: the poll's controls rest meanwhile. */
const launching = () =>
  waitFor(() =>
    expect(
      screen
        .getByRole('button', { name: en.meet.call.polls.launch })
        .hasAttribute('disabled')
    ).toBe(true)
  );

/** A draft whose launch answers only when `launched` is called. */
function slowLaunch() {
  view.current = {
    canManage: true,
    polls: [{ ...activePoll, status: 'draft' }],
  } as PollsView;
  const control = { launched: () => {} };
  send.mockImplementation(
    async (_meeting: string, action: { action: string }) => {
      if (action.action === 'launch') {
        await new Promise<void>((resolve) => {
          control.launched = resolve;
        });
        view.current = { canManage: true, polls: [activePoll] } as PollsView;
        return {};
      }
      view.current = { canManage: true, polls: [closedPoll] } as PollsView;
      return {};
    }
  );
  return control;
}

it('ends the running poll when the host stops and closes Polls for everyone', async () => {
  view.current = { canManage: true, polls: [activePoll] } as PollsView;
  send.mockImplementation(async () => {
    view.current = { canManage: true, polls: [closedPoll] } as PollsView;
    return {};
  });
  const onCloseForEveryone = vi.fn(async () => true);
  renderStage(onCloseForEveryone);
  await stopAndClose();
  await waitFor(() => expect(onCloseForEveryone).toHaveBeenCalledOnce());
  expect(send).toHaveBeenCalledWith('meeting', {
    action: 'close',
    pollId: 'poll-1',
  });
});

it('keeps Polls open when a poll is running again after the stop', async () => {
  // A co-host reopened the poll before the fresh read came back.
  view.current = { canManage: true, polls: [activePoll] } as PollsView;
  send.mockResolvedValue({});
  const onCloseForEveryone = vi.fn(async () => true);
  renderStage(onCloseForEveryone);
  await stopAndClose();
  await waitFor(() => expect(toastError).toHaveBeenCalled());
  expect(onCloseForEveryone).not.toHaveBeenCalled();
});

it('keeps Polls open until every close has answered, and when one is refused', async () => {
  const second = { ...activePoll, id: 'poll-2' };
  view.current = { canManage: true, polls: [activePoll, second] } as PollsView;
  let refuse = (_error: Error) => {};
  send.mockImplementation(
    async (_meeting: string, action: { pollId: string }) => {
      if (action.pollId === 'poll-1') throw new Error('refused');
      await new Promise<void>((_resolve, reject) => {
        refuse = reject;
      });
    }
  );
  const onCloseForEveryone = vi.fn(async () => true);
  renderStage(onCloseForEveryone);
  await stopAndClose();
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  // The first refusal does not end the stop while the other close is out.
  expect(
    screen.getByRole('button', { name: 'Close Polls' }).hasAttribute('disabled')
  ).toBe(true);
  refuse(new Error('offline'));
  await waitFor(() => expect(toastError).toHaveBeenCalled());
  expect(onCloseForEveryone).not.toHaveBeenCalled();
});

it('keeps Polls open when the server cannot confirm the polls ended', async () => {
  // Realtime already shows the poll closed, but the confirming read fails.
  view.current = { canManage: true, polls: [activePoll] } as PollsView;
  send.mockImplementation(async () => {
    view.current = { canManage: true, polls: [closedPoll] } as PollsView;
    return {};
  });
  fetchView
    .mockImplementationOnce(async () => view.current)
    .mockRejectedValueOnce(new Error('offline'));
  const onCloseForEveryone = vi.fn(async () => true);
  renderStage(onCloseForEveryone);
  await stopAndClose();
  await waitFor(() =>
    expect(toastError).toHaveBeenCalledWith(
      'Couldn’t stop Polls. It is still open.'
    )
  );
  expect(onCloseForEveryone).not.toHaveBeenCalled();
});

it('keeps Polls open when a reopen shows up during the confirming read', async () => {
  // The confirming read says closed, but while it is out the client sees a
  // co-host reopen the poll, and an older refresh then overwrites that.
  view.current = { canManage: true, polls: [activePoll] } as PollsView;
  let client: QueryClient | undefined;
  let atReadStart: unknown;
  send.mockImplementation(async () => {
    view.current = { canManage: true, polls: [closedPoll] } as PollsView;
    // Realtime shows this client its own close.
    client?.setQueryData(['polls'], view.current);
    return {};
  });
  fetchView
    .mockImplementationOnce(async () => view.current)
    .mockImplementationOnce(async () => {
      atReadStart = client?.getQueryData(['polls']);
      client?.setQueryData(['polls'], {
        canManage: true,
        polls: [activePoll],
      });
      client?.setQueryData(['polls'], {
        canManage: true,
        polls: [closedPoll],
      });
      return { canManage: true, polls: [closedPoll] };
    });
  const onCloseForEveryone = vi.fn(async () => true);
  client = renderStage(onCloseForEveryone).client;
  await stopAndClose();
  await waitFor(() => expect(toastError).toHaveBeenCalled());
  expect(onCloseForEveryone).not.toHaveBeenCalled();
  // The cache showed the poll closed when the read started.
  expect(atReadStart).toEqual({ canManage: true, polls: [closedPoll] });
});

it('closes when a refresh only starts during the confirming read', async () => {
  // The cache still shows the poll running; a refetch starting re-emits
  // that view without delivering new data, and is no reopen.
  view.current = { canManage: true, polls: [activePoll] } as PollsView;
  send.mockImplementation(async () => {
    view.current = { canManage: true, polls: [closedPoll] } as PollsView;
    return {};
  });
  let client: QueryClient | undefined;
  let release = () => {};
  fetchView
    .mockImplementationOnce(async () => view.current)
    .mockImplementationOnce(async () => {
      const read = { ...view.current } as PollsView;
      await new Promise<void>((resolve) => {
        release = resolve;
        void client?.refetchQueries({ queryKey: ['polls'] });
      });
      return read;
    });
  const onCloseForEveryone = vi.fn(async () => true);
  client = renderStage(onCloseForEveryone).client;
  await stopAndClose();
  await waitFor(() => expect(fetchView).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(client?.isFetching()).toBe(0));
  release();
  await waitFor(() => expect(onCloseForEveryone).toHaveBeenCalledOnce());
  expect(toastError).not.toHaveBeenCalled();
});

it('waits for a launch under way before closing Polls alone, and ends it', async () => {
  const launch = slowLaunch();
  const onCloseForEveryone = vi.fn(async () => true);
  renderStage(onCloseForEveryone, { solo: true });
  fireEvent.click(
    screen.getByRole('button', { name: en.meet.call.polls.launch })
  );
  await launching();
  fireEvent.click(screen.getByRole('button', { name: 'Close Polls' }));
  await waitFor(() =>
    expect(
      screen
        .getByRole('button', { name: 'Close Polls' })
        .hasAttribute('disabled')
    ).toBe(true)
  );
  expect(onCloseForEveryone).not.toHaveBeenCalled();
  launch.launched();
  await waitFor(() => expect(onCloseForEveryone).toHaveBeenCalledOnce());
  expect(send).toHaveBeenLastCalledWith('meeting', {
    action: 'close',
    pollId: 'poll-1',
  });
});

it('waits for a launch started before Polls remounted, and ends it', async () => {
  const launch = slowLaunch();
  const onCloseForEveryone = vi.fn(async () => true);
  const { showPanel } = renderStage(onCloseForEveryone, { solo: true });
  fireEvent.click(
    screen.getByRole('button', { name: en.meet.call.polls.launch })
  );
  await launching();
  // Another activity takes the pane, then Polls comes back.
  showPanel(false);
  showPanel(true);
  fireEvent.click(screen.getByRole('button', { name: 'Close Polls' }));
  await waitFor(() =>
    expect(
      screen
        .getByRole('button', { name: 'Close Polls' })
        .hasAttribute('disabled')
    ).toBe(true)
  );
  expect(onCloseForEveryone).not.toHaveBeenCalled();
  launch.launched();
  await waitFor(() => expect(onCloseForEveryone).toHaveBeenCalledOnce());
  expect(send).toHaveBeenLastCalledWith('meeting', {
    action: 'close',
    pollId: 'poll-1',
  });
});

it('refuses a launch clicked just before closing Polls alone, and closes', async () => {
  slowLaunch();
  const onCloseForEveryone = vi.fn(async () => true);
  renderStage(onCloseForEveryone, { solo: true });
  // No render or request reflects the launch yet when Close is clicked.
  fireEvent.click(
    screen.getByRole('button', { name: en.meet.call.polls.launch })
  );
  fireEvent.click(screen.getByRole('button', { name: 'Close Polls' }));
  await waitFor(() => expect(onCloseForEveryone).toHaveBeenCalledOnce());
  expect(send).not.toHaveBeenCalledWith('meeting', {
    action: 'launch',
    pollId: 'poll-1',
  });
  expect(screen.queryByRole('alert')).toBeNull();
});

it('closes Polls alone at once when nothing runs', async () => {
  view.current = {
    canManage: true,
    polls: [{ ...activePoll, status: 'draft' }],
  } as PollsView;
  const onCloseForEveryone = vi.fn(async () => true);
  renderStage(onCloseForEveryone, { solo: true });
  fireEvent.click(screen.getByRole('button', { name: 'Close Polls' }));
  await waitFor(() => expect(onCloseForEveryone).toHaveBeenCalledOnce());
  expect(fetchView).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

it('ends a poll it has not loaded yet when closing Polls alone', async () => {
  // The list has not loaded (after a rejoin, say) while a poll runs.
  view.current = null;
  let server = { canManage: true, polls: [activePoll] } as PollsView;
  fetchView.mockImplementation(async () => server);
  send.mockImplementation(async () => {
    server = { canManage: true, polls: [closedPoll] } as PollsView;
    return {};
  });
  const onCloseForEveryone = vi.fn(async () => true);
  renderStage(onCloseForEveryone, { solo: true });
  fireEvent.click(screen.getByRole('button', { name: 'Close Polls' }));
  await waitFor(() => expect(onCloseForEveryone).toHaveBeenCalledOnce());
  expect(send).toHaveBeenCalledWith('meeting', {
    action: 'close',
    pollId: 'poll-1',
  });
});

it('keeps Polls open when it cannot check for a running poll alone', async () => {
  view.current = null;
  fetchView.mockRejectedValue(new Error('offline'));
  const onCloseForEveryone = vi.fn(async () => true);
  renderStage(onCloseForEveryone, { solo: true });
  fireEvent.click(screen.getByRole('button', { name: 'Close Polls' }));
  await waitFor(() =>
    expect(toastError).toHaveBeenCalledWith(
      'Couldn’t stop Polls. It is still open.'
    )
  );
  expect(onCloseForEveryone).not.toHaveBeenCalled();
});

it('ends a running poll when closing Polls alone after its list failed to load', async () => {
  view.current = null;
  let server = { canManage: true, polls: [activePoll] } as PollsView;
  fetchView.mockImplementation(async () => server);
  send.mockImplementation(async () => {
    server = { canManage: true, polls: [closedPoll] } as PollsView;
    return {};
  });
  const onCloseForEveryone = vi.fn(async () => true);
  renderStage(onCloseForEveryone, { solo: true });
  await screen.findByText(en.meet.call.polls.load_error);
  fireEvent.click(screen.getByRole('button', { name: 'Close Polls' }));
  await waitFor(() => expect(onCloseForEveryone).toHaveBeenCalledOnce());
  expect(send).toHaveBeenCalledWith('meeting', {
    action: 'close',
    pollId: 'poll-1',
  });
});

it('closes Polls alone without ending polls this person may not manage', async () => {
  // The room lets them close activities, but Polls denies managing polls.
  view.current = null;
  fetchView.mockResolvedValue({ canManage: false, polls: [activePoll] });
  const onCloseForEveryone = vi.fn(async () => true);
  renderStage(onCloseForEveryone, { solo: true });
  fireEvent.click(screen.getByRole('button', { name: 'Close Polls' }));
  await waitFor(() => expect(onCloseForEveryone).toHaveBeenCalledOnce());
  expect(fetchView).toHaveBeenCalledOnce();
  expect(send).not.toHaveBeenCalled();
});

it('closes Polls alone at once when the loaded list denies managing polls', async () => {
  view.current = { canManage: false, polls: [activePoll] } as PollsView;
  const onCloseForEveryone = vi.fn(async () => true);
  renderStage(onCloseForEveryone, { solo: true });
  fireEvent.click(screen.getByRole('button', { name: 'Close Polls' }));
  await waitFor(() => expect(onCloseForEveryone).toHaveBeenCalledOnce());
  expect(fetchView).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});
