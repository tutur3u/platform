import type { QueryClient } from '@tanstack/react-query';
import { QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { MeetAiState, RoomMiraConsent } from '@tuturuuu/internal-api';
import { WorkspaceVisibilityProvider } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import { NextIntlClientProvider } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { MiraEnableDialog } from '../../live-assistant/mira-enable-dialog';
import { ConversationPanel } from './conversation-panel';
import { CallPanelOwnerContext } from './resizable-call-panel';
import { createRoomMiraAskQueue, RoomMiraAskQueue } from './use-room-mira-ask';

export const meetingId = 'synthetic-meeting';
export const wsId = 'synthetic-workspace';
export const accountId = 'synthetic-account';

export const roomOn = (revision = 1): RoomMiraConsent =>
  ({
    available: true,
    acceptance: {
      revision,
      acceptorAccountId: 'owner-account',
      acceptorName: 'Owner',
      capabilities: ['chat', 'captions', 'notes'],
      noticeVersion: '2026-11-24-room-v2',
      acceptedAt: 1_700_000_000_000,
      accountConfirmationRequired: true,
    },
    choice: 'on',
    lastChoice: 'on',
    pausing: false,
    canAccept: true,
    boxTickedByDefault: true,
    accountConfirmation: 'confirmed',
  }) as unknown as RoomMiraConsent;

export const roomAcceptedPendingChoice = (revision = 1): RoomMiraConsent =>
  ({
    ...roomOn(revision),
    choice: null,
    lastChoice: null,
  }) as unknown as RoomMiraConsent;

function ToggleRoomPanel({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(true);
  const [queue] = useState(createRoomMiraAskQueue);
  return (
    <RoomMiraAskQueue.Provider value={queue}>
      <button type="button" onClick={() => setOpen((value) => !value)}>
        Toggle room panel
      </button>
      {open ? children : null}
    </RoomMiraAskQueue.Provider>
  );
}

export function renderRoom({
  client,
  messageId = 'refused-msg-1',
  withDialog = false,
  canManage = true,
  aiState = {
    available: false,
    unavailableReason: 'audience',
  } as unknown as MeetAiState,
}: {
  client: QueryClient;
  messageId?: string;
  withDialog?: boolean;
  canManage?: boolean;
  aiState?: MeetAiState;
}) {
  const onSendChat = vi.fn(async () => ({ id: messageId }));
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <WorkspaceVisibilityProvider actorId={accountId}>
          <CallPanelOwnerContext.Provider value={accountId}>
            {withDialog && (
              <MiraEnableDialog
                wsId={wsId}
                meetingId={meetingId}
                data={aiState}
                canManage={canManage}
              />
            )}
            <ToggleRoomPanel>
              <ConversationPanel
                solo={false}
                chat={[]}
                onSendChat={onSendChat}
                selfUserId="self-user"
                accountId={accountId}
                meetingId={meetingId}
                wsId={wsId}
              />
            </ToggleRoomPanel>
          </CallPanelOwnerContext.Provider>
        </WorkspaceVisibilityProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  return { onSendChat };
}
