// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { Dialog } from '@tuturuuu/ui/dialog';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import enMessages from '../../../../../../apps/meet/messages/en.json';
import { MeetToolProvider } from '../tools/context';
import { WorkspaceItemShareDialog } from './workspace-item-share-dialog';

const api = vi.hoisted(() => ({
  getMeetWorkspaceItemSharing: vi.fn(),
  updateMeetWorkspaceItemSharing: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api/meet-call', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...api,
}));

const meetingId = 'm1';
const instanceId = '55555555-6666-4777-8888-999999999999';
const aliceId = '11111111-1111-4111-8111-111111111111';
const bobId = '22222222-2222-4222-8222-222222222222';

function renderDialog() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider
        locale="en"
        messages={enMessages}
        onError={(error) => {
          throw error;
        }}
      >
        <MeetToolProvider
          value={{
            meetingId,
            accountId: aliceId,
            requiresAccount: false,
            enabled: true,
            canManage: true,
            close: () => undefined,
          }}
        >
          <Dialog open>
            <WorkspaceItemShareDialog
              meetingId={meetingId}
              instanceId={instanceId}
              href="https://tuturuuu.com/slides/ws-1/deck-1"
            />
          </Dialog>
        </MeetToolProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  api.getMeetWorkspaceItemSharing.mockReset();
  api.updateMeetWorkspaceItemSharing.mockReset();
});
afterEach(cleanup);

it('lets a Slides manager switch between Restricted and Workspace and revoke a member', async () => {
  const initial = {
    app: 'slides' as const,
    personal: false,
    canManage: true,
    visibility: 'restricted' as const,
    members: [
      { userId: aliceId, displayName: 'Alice', role: 'admin' as const },
      { userId: bobId, displayName: 'Bob', role: 'viewer' as const },
    ],
    workspaceMembers: [
      { userId: aliceId, displayName: 'Alice' },
      { userId: bobId, displayName: 'Bob' },
    ],
  };
  api.getMeetWorkspaceItemSharing.mockResolvedValue(initial);
  api.updateMeetWorkspaceItemSharing.mockResolvedValue({
    ...initial,
    visibility: 'workspace' as const,
  });

  renderDialog();
  const workspaceToggle = await screen.findByRole('radio', {
    name: /Workspace/i,
  });
  fireEvent.click(workspaceToggle);
  await waitFor(() =>
    expect(api.updateMeetWorkspaceItemSharing).toHaveBeenCalledWith(meetingId, {
      action: 'visibility',
      instanceId,
      visibility: 'workspace',
    })
  );

  // Never offers a public visibility toggle from inside a meeting.
  expect(screen.queryByRole('radio', { name: /Public/i })).toBeNull();

  // Can revoke Bob (viewer) while admin Alice has no remove button.
  const removeButtons = screen.getAllByRole('button', { name: /Remove/i });
  expect(removeButtons).toHaveLength(1);
  fireEvent.click(removeButtons[0] as HTMLElement);
  await waitFor(() =>
    expect(api.updateMeetWorkspaceItemSharing).toHaveBeenCalledWith(meetingId, {
      action: 'revoke',
      instanceId,
      userId: bobId,
    })
  );
});

it('explains Docs workspace permissions and never renders visibility toggles for Docs', async () => {
  api.getMeetWorkspaceItemSharing.mockResolvedValue({
    app: 'docs' as const,
    personal: false,
    canManage: false,
    visibility: 'workspace_permission' as const,
    members: [],
    workspaceMembers: [],
  });

  renderDialog();
  expect(
    await screen.findByText(
      enMessages.meet.call.workspace_items.sharing.explain.docs
    )
  ).toBeTruthy();
  expect(screen.queryByRole('radio')).toBeNull();
  expect(screen.getByRole('button', { name: /Copy link/i })).toBeTruthy();
});
