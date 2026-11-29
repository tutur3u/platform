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
import { InternalApiError } from '@tuturuuu/internal-api/client';
import type { UpskiiNativeState } from '@tuturuuu/internal-api/upskii-native';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../../apps/meet/messages/en.json';
import { UpskiiNativePanel } from './upskii-native-panel';

const request = vi.hoisted(() => vi.fn());
vi.mock('@tuturuuu/internal-api/upskii-native', async (original) => ({
  ...(await original<object>()),
  requestUpskiiNative: request,
}));

const draft: UpskiiNativeState = {
  requests: [],
  allowedActions: ['submit'],
  content: {
    kind: 'assessment',
    attempt: {
      status: 'in_progress',
      id: 'a1',
      deadlineAt: null,
      questions: [
        {
          kind: 'number',
          id: 'n',
          prompt: 'How many?',
          min: 0,
          max: 10,
          step: 1,
        },
      ],
      answers: { n: 4 },
    },
  },
};
const submitted: UpskiiNativeState = {
  requests: [],
  content: {
    kind: 'assessment',
    attempt: { status: 'submitted', id: 'a1', score: null, maxScore: null },
  },
};
const presentation = {
  item: {
    id: 'i1',
    kind: 'assessment' as const,
    title: 'Practice',
    url: 'https://app.upskii.com',
  },
  presenterId: 'host',
  startedAt: '2026-11-29T08:00:00Z',
  instanceId: 'p1',
  revision: 1,
};

function renderActivity() {
  const client = new QueryClient();
  const tree = (instanceId: string) => (
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <UpskiiNativePanel
          meetingId="m1"
          presentation={{ ...presentation, instanceId }}
          changed={0}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  const view = render(tree(presentation.instanceId));
  return { ...view, client, replace: (id: string) => view.rerender(tree(id)) };
}

const numeric = () =>
  screen.getByRole('spinbutton', { name: 'How many?' }) as HTMLInputElement;
const submit = () =>
  screen.getByRole('button', {
    name: messages.meet.call.upskii.native.submit,
  }) as HTMLButtonElement;

beforeEach(() => request.mockReset().mockResolvedValue(draft));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('clears a saved numeric draft on submit and unlocks after a deterministic refusal', async () => {
  request
    .mockResolvedValueOnce(draft)
    .mockRejectedValueOnce(new InternalApiError('Invalid', 400))
    .mockResolvedValueOnce(submitted);
  renderActivity();
  await screen.findByRole('spinbutton');
  expect(numeric().valueAsNumber).toBe(4);

  fireEvent.change(numeric(), { target: { value: '' } });
  fireEvent.click(submit());
  await screen.findByRole('alert');
  expect(request.mock.calls[1]?.[0].operation).toEqual({
    action: 'submit',
    attemptId: 'a1',
    answers: [],
  });
  expect(numeric().matches(':disabled')).toBe(false);

  fireEvent.change(numeric(), { target: { value: '6' } });
  fireEvent.click(submit());
  await screen.findByText(messages.meet.call.upskii.native.submitted);
  expect(request.mock.calls[2]?.[0].operation.answers).toEqual([
    { questionId: 'n', value: 6 },
  ]);
});

it('keeps an uncertain submit locked until a fresh state read confirms an open attempt', async () => {
  request
    .mockResolvedValueOnce(draft)
    .mockRejectedValueOnce(new Error('connection lost'));
  renderActivity();
  await screen.findByRole('spinbutton');
  fireEvent.click(submit());
  await screen.findByText(
    messages.meet.call.upskii.native.submission_uncertain
  );
  expect(submit().disabled).toBe(true);
  fireEvent.click(submit());
  expect(request).toHaveBeenCalledTimes(2);
  fireEvent.click(
    screen.getByRole('button', {
      name: messages.meet.call.upskii.native.refresh,
    })
  );
  await waitFor(() => expect(submit().disabled).toBe(false));
  expect(request.mock.calls.map(([input]) => input.operation.action)).toEqual([
    'state',
    'submit',
    'state',
  ]);
});

it('reconciles a committed submit through state without sending the answers again', async () => {
  request
    .mockResolvedValueOnce(draft)
    .mockRejectedValueOnce(new Error('connection lost'))
    .mockResolvedValueOnce(submitted);
  renderActivity();
  await screen.findByRole('spinbutton');
  fireEvent.click(submit());
  await screen.findByText(
    messages.meet.call.upskii.native.submission_uncertain
  );
  fireEvent.click(
    screen.getByRole('button', {
      name: messages.meet.call.upskii.native.refresh,
    })
  );
  await screen.findByText(messages.meet.call.upskii.native.submitted);
  expect(request.mock.calls.map(([input]) => input.operation.action)).toEqual([
    'state',
    'submit',
    'state',
  ]);
});

it.each([
  { kind: 'unavailable' },
  { kind: 'link_required' },
  { kind: 'not_member' },
  { kind: 'submission_received' },
  { kind: 'assessment', attempt: { status: 'unavailable' } },
] as const)(
  'shows the canonical $kind state after an uncertain submit',
  async (content) => {
    request
      .mockResolvedValueOnce(draft)
      .mockRejectedValueOnce(new Error('connection lost'))
      .mockResolvedValueOnce({
        content,
        requests: [],
        allowedActions: ['join'],
      });
    renderActivity();
    await screen.findByRole('spinbutton');
    fireEvent.click(submit());
    await screen.findByText(
      messages.meet.call.upskii.native.submission_uncertain
    );
    fireEvent.click(
      screen.getByRole('button', {
        name: messages.meet.call.upskii.native.refresh,
      })
    );
    await waitFor(() => {
      expect(screen.queryByRole('spinbutton')).toBeNull();
      expect(
        screen.queryByText(
          messages.meet.call.upskii.native.submission_uncertain
        )
      ).toBeNull();
    });
    if (content.kind === 'not_member')
      expect(
        screen.getByRole<HTMLButtonElement>('button', {
          name: messages.meet.call.upskii.native.join,
        }).disabled
      ).toBe(false);
    expect(request.mock.calls.map(([input]) => input.operation.action)).toEqual(
      ['state', 'submit', 'state']
    );
  }
);

it.each(['replace', 'leave'] as const)(
  'aborts an in-flight mutation on %s and discards its late result',
  async (end) => {
    let complete: (value: UpskiiNativeState) => void = () => undefined;
    request.mockResolvedValueOnce(draft).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        })
    );
    const view = renderActivity();
    await screen.findByRole('spinbutton');
    fireEvent.click(submit());
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    const signal = request.mock.calls[1]?.[1] as AbortSignal;
    if (end === 'replace') view.replace('p2');
    else view.unmount();
    expect(signal.aborted).toBe(true);
    await act(async () => complete(submitted));
    expect(
      screen.queryByText(messages.meet.call.upskii.native.submitted)
    ).toBeNull();
    await waitFor(() =>
      expect(
        view.client.getQueryData([
          'meet',
          'upskii-native',
          'm1',
          undefined,
          'p1',
          0,
        ])
      ).toBeUndefined()
    );
  }
);

it('keeps prior host-paced answers for the final explicit submission and leaves ranking opt-in off', async () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  const client = new QueryClient();
  const run = {
    startAt: 1000,
    deadlineAt: 31000,
    mode: 'host-paced' as const,
    questionCount: 2,
    questionIndex: 0,
    allowGuests: false,
    closed: false,
    revealed: false,
    leaderboard: true,
  };
  const question = (id: string, prompt: string): UpskiiNativeState => ({
    ...draft,
    content: {
      kind: 'assessment',
      attempt: {
        status: 'in_progress',
        id: 'a1',
        deadlineAt: null,
        questions: [{ kind: 'short', id, prompt }],
      },
    },
  });
  request
    .mockResolvedValueOnce(question('first', 'First question'))
    .mockResolvedValueOnce(question('last', 'Last question'))
    .mockResolvedValueOnce(submitted);
  const tree = (questionIndex: number) => (
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <UpskiiNativePanel
          meetingId="m1"
          presentation={presentation}
          changed={0}
          live={{ run: { ...run, questionIndex }, phase: 'open', guest: false }}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  const view = render(tree(0));
  fireEvent.change(
    await screen.findByRole('textbox', { name: 'First question' }),
    {
      target: { value: 'First answer' },
    }
  );
  expect(
    screen.queryByRole('button', {
      name: messages.meet.call.upskii.native.submit,
    })
  ).toBeNull();
  view.rerender(tree(1));
  expect(screen.queryByRole('textbox', { name: 'First question' })).toBeNull();
  fireEvent.change(
    await screen.findByRole('textbox', { name: 'Last question' }),
    {
      target: { value: 'Last answer' },
    }
  );
  expect(screen.getByRole('checkbox').getAttribute('aria-checked')).toBe(
    'false'
  );
  fireEvent.click(submit());
  await screen.findByText(messages.meet.call.upskii.native.submitted);
  expect(request.mock.lastCall?.[0]).toEqual({
    meetingId: 'm1',
    presentationKey: 'p1',
    live: true,
    operation: {
      action: 'submit',
      attemptId: 'a1',
      answers: [
        { questionId: 'first', value: 'First answer' },
        { questionId: 'last', value: 'Last answer' },
      ],
    },
  });
});
