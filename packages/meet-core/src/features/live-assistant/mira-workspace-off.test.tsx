// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { WorkspaceVisibilityProvider } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../apps/meet/messages/en.json';
import vietnamese from '../../../../../apps/meet/messages/vi.json';

const f = vi.hoisted(() => ({
  read: vi.fn(),
  workspace: vi.fn(),
  open: undefined as ((tab: string) => void) | undefined,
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

import { MiraAdultNotice } from './mira-adult-notice';
import { MiraWorkspaceOff } from './mira-workspace-off';

const copy = messages.meet.mira_adults;
const off = { attested: false, attestedAt: null, attestedByCurrentUser: false };
const refused = (status: number) =>
  Object.assign(new Error('Synthetic refusal'), { status });

function show(locale: 'en' | 'vi' = 'en') {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <NextIntlClientProvider
        locale={locale}
        messages={locale === 'en' ? messages : vietnamese}
      >
        <WorkspaceVisibilityProvider actorId="synthetic-account">
          <MiraWorkspaceOff wsId="synthetic-workspace" />
        </WorkspaceVisibilityProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  f.open = vi.fn();
  f.workspace.mockResolvedValue({ creator_id: 'synthetic-account' });
});
afterEach(cleanup);

it('gives a non-owner the neutral message without querying the setting', async () => {
  f.workspace.mockResolvedValue({ creator_id: 'someone-else' });
  show();
  expect(screen.getByText(copy.workspace_off)).toBeTruthy();
  await waitFor(() => expect(f.workspace).toHaveBeenCalled());
  expect(screen.queryByRole('button')).toBeNull();
  expect(f.read).not.toHaveBeenCalled();
});

it('gives the workspace owner a button to the Mira settings', async () => {
  f.read.mockResolvedValue(off);
  show();
  expect(screen.getByText(copy.workspace_off)).toBeTruthy();
  fireEvent.click(
    await screen.findByRole('button', { name: copy.accept_workspace_terms })
  );
  expect(f.open).toHaveBeenCalledExactlyOnceWith('mira');
  expect(screen.queryByText(copy.ask_owner)).toBeNull();
});

it('shows the neutral message in Vietnamese when the setting read is refused', async () => {
  f.read.mockRejectedValue(refused(403));
  show('vi');
  await waitFor(() => expect(f.read).toHaveBeenCalled());
  expect(
    screen.getByText(vietnamese.meet.mira_adults.workspace_off)
  ).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
  expect(f.open).not.toHaveBeenCalled();
});

it('names the reason alone while it cannot tell who may change the setting', async () => {
  f.read.mockRejectedValue(refused(500));
  show();
  await waitFor(() => expect(f.read).toHaveBeenCalled());
  expect(screen.getByText(copy.workspace_off)).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.queryByText(copy.ask_owner)).toBeNull();
});

it('offers no button where the meeting settings cannot be opened', async () => {
  f.open = undefined;
  f.read.mockResolvedValue(off);
  show();
  await waitFor(() => expect(f.read).toHaveBeenCalled());
  expect(screen.getByText(copy.workspace_off)).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
});

it('states the 18+ rule as a sentence and a describing id, never as a badge', () => {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <button type="button" aria-describedby="adults">
        Mira
      </button>
      <MiraAdultNotice id="adults" />
      <MiraAdultNotice consent />
    </NextIntlClientProvider>
  );
  const control = screen.getByRole('button', {
    name: 'Mira',
    description: copy.notice,
  });
  expect(control.textContent).toBe('Mira');
  expect(document.getElementById('adults')?.textContent).toBe(copy.notice);
  expect(screen.getByText(copy.consent)).toBeTruthy();
});
