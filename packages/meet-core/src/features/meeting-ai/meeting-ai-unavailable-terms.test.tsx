// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { WorkspaceVisibilityProvider } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import en from '../../../../../apps/meet/messages/en.json';
import vi_ from '../../../../../apps/meet/messages/vi.json';

const f = vi.hoisted(() => ({
  read: vi.fn(),
  workspace: vi.fn(),
  open: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api/workspaces', () => ({
  getWorkspace: f.workspace,
}));
vi.mock('@tuturuuu/internal-api/workspace-configs', () => ({
  getMiraAudienceAttestation: f.read,
  updateMiraAudienceAttestation: vi.fn(),
}));
vi.mock('../call/components/call-settings-link', () => ({
  useOpenCallSettings: () => f.open,
}));

import { MeetingAiUnavailable } from './meeting-ai-unavailable';

const ACCOUNT = 'synthetic-account';
// The setting read reports missing or out-of-date terms as not accepted.
const notAccepted = {
  attested: false,
  attestedAt: null,
  attestedByCurrentUser: false,
  canEdit: true,
};

function show(messages: typeof en = en) {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <NextIntlClientProvider locale="en" messages={messages}>
        <WorkspaceVisibilityProvider actorId={ACCOUNT}>
          <MeetingAiUnavailable
            block={{ kind: 'off', reason: 'audience' }}
            wsId="synthetic-workspace"
          />
        </WorkspaceVisibilityProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  f.read.mockResolvedValue(notAccepted);
});
afterEach(cleanup);

it('prompts the workspace owner to accept the current terms when transcripts are blocked', async () => {
  f.workspace.mockResolvedValue({ creator_id: ACCOUNT });
  show();
  const status = screen.getByRole('status');
  expect(status.textContent).toContain(en.meet.ai.off_title);
  expect(
    await screen.findByText(en.meet.mira_adults.workspace_off)
  ).toBeTruthy();
  expect(
    screen.getByRole('button', {
      name: en.meet.mira_adults.accept_workspace_terms,
    })
  ).toBeTruthy();
});

it.each([
  ['English', en],
  ['Vietnamese', vi_],
] as const)(
  'tells a participant in %s that the owner must accept, with no action',
  async (_label, messages) => {
    f.workspace.mockResolvedValue({ creator_id: 'synthetic-owner' });
    show(messages);
    expect(
      await screen.findByText(messages.meet.mira_adults.owner_needed)
    ).toBeTruthy();
    await waitFor(() => expect(f.workspace).toHaveBeenCalled());
    expect(screen.queryByRole('button')).toBeNull();
    expect(f.read).not.toHaveBeenCalled();
  }
);
