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
  update: vi.fn(),
  workspace: vi.fn(),
  open: undefined as ((tab: string) => void) | undefined,
}));
vi.mock('@tuturuuu/internal-api/workspaces', () => ({
  getWorkspace: f.workspace,
}));
vi.mock('@tuturuuu/internal-api/workspace-configs', () => ({
  getMiraAudienceAttestation: f.read,
  updateMiraAudienceAttestation: f.update,
}));
vi.mock('../call/components/call-settings-link', () => ({
  useOpenCallSettings: () => f.open,
}));

import { MiraAdultNotice } from './mira-adult-notice';
import {
  clearMiraEnableRequest,
  registerMiraEnableHost,
  useMiraEnableRequest,
} from './mira-enable-request';
import { MiraWorkspaceOff } from './mira-workspace-off';

const copy = messages.meet.mira_adults;
const off = {
  attested: false,
  attestedAt: null,
  attestedByCurrentUser: false,
  canEdit: true,
};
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
  // The settings server decides who may accept; by default this viewer cannot.
  f.read.mockResolvedValue({ ...off, canEdit: false, editRole: null });
});
afterEach(cleanup);

it('gives someone who cannot accept the neutral message and no write', async () => {
  show();
  expect(await screen.findByText(copy.owner_needed)).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
  expect(f.update).not.toHaveBeenCalled();
});

it('gives a current admin the same owner action', async () => {
  f.read.mockResolvedValue({ ...off, canEdit: true, editRole: 'admin' });
  show();
  expect(await screen.findByText(copy.workspace_off)).toBeTruthy();
  expect(
    screen.getByRole('button', { name: copy.accept_workspace_terms })
  ).toBeTruthy();
});

it('gives the workspace owner a button to the Mira settings', async () => {
  f.read.mockResolvedValue(off);
  show();
  expect(await screen.findByText(copy.workspace_off)).toBeTruthy();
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
    await screen.findByText(vietnamese.meet.mira_adults.owner_needed)
  ).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
  expect(f.open).not.toHaveBeenCalled();
});

it('names the reason alone while it cannot tell who may change the setting', async () => {
  f.read.mockRejectedValue(refused(500));
  show();
  await waitFor(() => expect(f.read).toHaveBeenCalled());
  expect(screen.getByText(copy.terms_needed)).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.queryByText(copy.ask_owner)).toBeNull();
});

it('offers no owner action when the settings server says the creator cannot edit', async () => {
  // The workspace read names this viewer as creator, but the settings
  // server is the authority on who may accept.
  f.read.mockResolvedValue({ ...off, canEdit: false });
  show();
  expect(await screen.findByText(copy.owner_needed)).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
  expect(f.open).not.toHaveBeenCalled();
});

it('asks the owner to accept again when the stored terms are out of date', async () => {
  // The setting read reports an acceptance of older terms as not accepted.
  f.read.mockResolvedValue({ ...off, canEdit: true });
  show();
  expect(await screen.findByText(copy.workspace_off)).toBeTruthy();
  expect(copy.workspace_off).toMatch(/terms/i);
  expect(
    screen.getByRole('button', { name: copy.accept_workspace_terms })
  ).toBeTruthy();
  expect(screen.queryByText(copy.allowed)).toBeNull();
});

it.each(['en', 'vi'] as const)(
  'tells everyone else in %s that the owner must accept the terms',
  async (locale) => {
    f.workspace.mockResolvedValue({ creator_id: 'someone-else' });
    show(locale);
    const words = (locale === 'en' ? messages : vietnamese).meet.mira_adults;
    expect(await screen.findByText(words.owner_needed)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  }
);

it('offers no button where neither the dialog nor the settings can open', async () => {
  f.open = undefined;
  f.read.mockResolvedValue(off);
  show();
  expect(await screen.findByText(copy.workspace_off)).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
});

it('opens the call Mira dialog for the owner instead of accepting inline', async () => {
  const release = registerMiraEnableHost();
  try {
    f.read.mockResolvedValue(off);
    show();
    fireEvent.click(await screen.findByRole('button', { name: copy.allow }));
    expect(f.update).not.toHaveBeenCalled();
    const seen: unknown[] = [];
    function Probe() {
      seen.push(useMiraEnableRequest());
      return null;
    }
    render(<Probe />);
    expect(seen.at(-1)).toEqual({ reason: 'workspace' });
  } finally {
    clearMiraEnableRequest();
    release();
  }
});

it('says AI is on once the workspace has accepted', async () => {
  f.read.mockResolvedValue({
    attested: true,
    attestedAt: '2026-11-30T04:00:00.000Z',
    attestedByCurrentUser: true,
    canEdit: true,
  });
  show();
  expect(await screen.findByText(copy.allowed)).toBeTruthy();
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
