// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { InternalApiError } from '@tuturuuu/internal-api';
import { WorkspaceVisibilityProvider } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import { afterEach, expect, it, vi } from 'vitest';

const { ask, readPolicy, setChoice, readAudience, openSettings } = vi.hoisted(
  () => ({
    ask: vi.fn(),
    readPolicy: vi.fn(),
    setChoice: vi.fn(),
    readAudience: vi.fn(),
    openSettings: vi.fn(),
  })
);
const isMeetUxV2 = vi.hoisted(() => vi.fn());
vi.mock('../prejoin/prejoin-context', async (original) => ({
  ...(await original<typeof import('../prejoin/prejoin-context')>()),
  useMeetUxV2: isMeetUxV2,
}));
vi.mock('@tuturuuu/internal-api/workspace-configs', () => ({
  getMiraAudienceAttestation: readAudience,
  updateMiraAudienceAttestation: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api/workspaces', () => ({
  getWorkspace: async () => ({ creator_id: 'actor' }),
}));
vi.mock('../../meet-settings/open-settings', () => ({
  useOpenMeetSettings: () => openSettings,
}));
vi.mock('@tuturuuu/internal-api', () => ({
  askPersonalMeetAssistant: ask,
  readPrivateMiraPolicy: readPolicy,
  setPrivateMiraChoice: setChoice,
  InternalApiError: class extends Error {
    constructor(
      message: string,
      public status: number,
      public code?: string
    ) {
      super(message);
    }
  },
}));
vi.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () =>
    Object.assign((key: string) => key, { rich: (key: string) => key }),
}));
vi.mock('./mira-profile', () => ({
  MiraProfile: () => <span>Mira</span>,
  MiraAvatar: () => <span />,
}));
vi.mock('./chat-message-body', () => ({
  ChatMessageBody: ({ body }: { body: string }) => <p>{body}</p>,
}));

import { PersonalChat } from './personal-chat';

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it.each([
  [422, undefined, true],
  [422, 'MIRA_PRIVATE_REQUEST_FAILED', true],
  [409, undefined, false],
  [503, undefined, false],
] as const)(
  'retries status %i with code %s and sends a new ID only for a confirmed terminal receipt',
  async (status, code, newId) => {
    ask
      .mockRejectedValueOnce(new InternalApiError('unavailable', status, code))
      .mockResolvedValueOnce({ text: 'Answer' });
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { mutations: { retry: false } } })
        }
      >
        <PersonalChat meetingId="room" onShare={vi.fn()} />
      </QueryClientProvider>
    );
    fireEvent.change(screen.getByRole('textbox', { name: 'personal_chat' }), {
      target: { value: 'Hello' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'send' }));
    await screen.findByRole('alert');
    expect(
      (screen.getByRole('button', { name: 'send' }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'retry' }));
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(2));
    const first = ask.mock.calls[0]![1].requestId;
    const second = ask.mock.calls[1]![1].requestId;
    if (newId) expect(second).not.toBe(first);
    else expect(second).toBe(first);
    await screen.findByText('Answer');
  }
);

it('confirms the current account choice and retries the same private request', async () => {
  ask
    .mockRejectedValueOnce(
      new InternalApiError('Consent required', 403, 'MIRA_CONSENT_REQUIRED')
    )
    .mockResolvedValueOnce({ text: 'Private answer' });
  readPolicy
    .mockResolvedValueOnce({
      accountId: 'actor',
      available: true,
      version: 'notice',
      choice: null,
    })
    .mockResolvedValueOnce({
      accountId: 'actor',
      available: true,
      version: 'notice',
      choice: { choice: 'continue', accountId: 'actor', meetingId: 'room' },
    });
  setChoice.mockResolvedValue({});
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PersonalChat meetingId="room" accountId="actor" onShare={vi.fn()} />
    </QueryClientProvider>
  );
  fireEvent.change(screen.getByRole('textbox', { name: 'personal_chat' }), {
    target: { value: 'Hello' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'send' }));
  fireEvent.click(await screen.findByRole('button', { name: 'turn_on' }));
  expect(setChoice).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'phase_continue' }));
  await screen.findByText('Private answer');
  expect(setChoice).toHaveBeenCalledExactlyOnceWith(
    'room',
    'notice',
    'continue',
    'actor'
  );
  expect(ask.mock.calls[1]?.[1]).toEqual(ask.mock.calls[0]?.[1]);
});

it.each(['ask', 'prepare'] as const)(
  'a rate-limited %s blocks Send and Retry after editing the draft',
  async (phase) => {
    const rateLimited = Object.assign(
      new InternalApiError('Throttled', 429, 'MIRA_PRIVATE_RATE_LIMITED'),
      { retryAfter: 60 }
    );
    isMeetUxV2.mockReturnValue(phase === 'prepare');
    if (phase === 'ask') ask.mockRejectedValueOnce(rateLimited);
    else
      readPolicy
        .mockResolvedValueOnce({
          available: true,
          accountId: 'actor',
          choice: { choice: 'continue' },
        })
        .mockRejectedValueOnce(rateLimited);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <PersonalChat meetingId="room" accountId="actor" onShare={vi.fn()} />
      </QueryClientProvider>
    );
    if (phase === 'prepare')
      await waitFor(() => expect(readPolicy).toHaveBeenCalledOnce());
    const draft = screen.getByRole('textbox', { name: 'personal_chat' });
    const send = screen.getByRole<HTMLButtonElement>('button', {
      name: 'send',
    });
    fireEvent.change(draft, { target: { value: 'Hello' } });
    fireEvent.click(send);
    await screen.findByRole('alert');
    const retry = screen.getByRole<HTMLButtonElement>('button', {
      name: 'retry_in',
    });
    fireEvent.change(draft, { target: { value: 'A different prompt' } });
    expect(retry.disabled).toBe(true);
    expect(send.disabled).toBe(true);
    fireEvent.submit(draft.closest('form')!);
    expect(ask).toHaveBeenCalledTimes(phase === 'ask' ? 1 : 0);
    expect(readPolicy).toHaveBeenCalledTimes(phase === 'prepare' ? 2 : 0);
  }
);

function refuseForWorkspace() {
  ask.mockRejectedValueOnce(
    new InternalApiError(
      'Workspace ineligible',
      403,
      'MIRA_WORKSPACE_UNAVAILABLE'
    )
  );
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <WorkspaceVisibilityProvider actorId="actor">
        <PersonalChat
          meetingId="room"
          accountId="actor"
          wsId="workspace"
          onShare={vi.fn()}
        />
      </WorkspaceVisibilityProvider>
    </QueryClientProvider>
  );
  fireEvent.change(screen.getByRole('textbox', { name: 'personal_chat' }), {
    target: { value: 'Hello' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'send' }));
}

it('sends the workspace owner to the Mira settings when the workspace has not declared 18+', async () => {
  readAudience.mockResolvedValue({
    attested: false,
    attestedAt: null,
    attestedByCurrentUser: false,
    canEdit: true,
  });
  refuseForWorkspace();
  fireEvent.click(
    await screen.findByRole('button', { name: 'accept_workspace_terms' })
  );
  expect(openSettings).toHaveBeenCalledExactlyOnceWith('mira');
  expect(readAudience).toHaveBeenCalledWith('workspace');
  expect(screen.getByRole('alert').textContent).toContain('workspace_off');
  expect(screen.queryByText('ask_owner')).toBeNull();
  expect(screen.queryByText('personal_workspace_unavailable')).toBeNull();
  expect(screen.queryByRole('button', { name: 'turn_on' })).toBeNull();
  expect(setChoice).not.toHaveBeenCalled();
});

it('shows a member a neutral refusal when workspace acceptance is missing', async () => {
  readAudience.mockRejectedValue(new InternalApiError('Denied', 403));
  refuseForWorkspace();
  await screen.findByText('owner_needed');
  expect(screen.getByRole('alert').textContent).toContain('owner_needed');
  expect(
    screen.queryByRole('button', { name: 'accept_workspace_terms' })
  ).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
  expect(openSettings).not.toHaveBeenCalled();
  expect(setChoice).not.toHaveBeenCalled();
});

it('keeps the 18+ rule out of the composer and states it beside Continue', async () => {
  ask.mockRejectedValueOnce(
    new InternalApiError('Consent required', 403, 'MIRA_CONSENT_REQUIRED')
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PersonalChat meetingId="room" accountId="actor" onShare={vi.fn()} />
    </QueryClientProvider>
  );
  const described = (element: HTMLElement) =>
    document.getElementById(element.getAttribute('aria-describedby') ?? '')
      ?.textContent;
  const composer = screen.getByRole('textbox', { name: 'personal_chat' });
  expect(composer.getAttribute('aria-describedby')).toBeNull();
  fireEvent.change(composer, { target: { value: 'Hello' } });
  fireEvent.click(screen.getByRole('button', { name: 'send' }));
  fireEvent.click(await screen.findByRole('button', { name: 'turn_on' }));
  expect(
    described(screen.getByRole('button', { name: 'phase_continue' }))
  ).toBe('consent');
  expect(setChoice).not.toHaveBeenCalled();
});

it('opens a supplied slide and sends only the confirmed excerpt through the room callback', async () => {
  ask.mockResolvedValueOnce({ text: 'Private answer with an example' });
  const openSlide = vi.fn();
  const onShare = vi.fn(async () => undefined);
  const referenceForAnswer = vi.fn(() => ({
    title: 'Lesson 04 · Slide 12 · Base cases',
    onOpenSlide: openSlide,
  }));
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PersonalChat
        meetingId="room"
        onShare={onShare}
        referenceForAnswer={referenceForAnswer}
      />
    </QueryClientProvider>
  );

  expect(screen.getByText('empty')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'openSlide' })).toBeNull();
  fireEvent.change(screen.getByRole('textbox', { name: 'personal_chat' }), {
    target: { value: 'Explain recursion' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'send' }));
  await screen.findByText('Private answer with an example');
  expect(referenceForAnswer).toHaveBeenCalledWith(
    expect.objectContaining({
      question: 'Explain recursion',
      body: 'Private answer with an example',
    })
  );
  expect(ask).toHaveBeenCalledWith(
    'room',
    expect.objectContaining({
      question: 'Explain recursion',
      history: [],
    })
  );
  fireEvent.click(screen.getByRole('button', { name: 'openSlide' }));
  expect(openSlide).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: 'shareSnippet' }));
  expect(onShare).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole('textbox', { name: 'personal_share' }), {
    target: { value: 'Reviewed excerpt' },
  });
  fireEvent.click(
    screen.getByRole('button', { name: 'personal_share_confirm' })
  );
  await waitFor(() => expect(onShare).toHaveBeenCalledWith('Reviewed excerpt'));
});
