'use client';

import { Captions } from '@tuturuuu/icons';
import { NotesSharingControl } from '@tuturuuu/meet-core/features/meeting-ai/notes-sharing-control';
import { MeetingAiPanel } from '@tuturuuu/meet-core/features/meeting-ai/meeting-ai-panel';
import { retryClientChunkLoad } from '@tuturuuu/utils/client-chunk-load';
import { useTranslations } from 'next-intl';
import { type ComponentProps, lazy, Suspense } from 'react';
import { MEETING_APP } from '@tuturuuu/meet-core/runtime';
import { AccountRequiredState } from './account-required-state';
import type { MeetRoomController } from '../lib/room-controller';
import { leadBoardKey } from '../whiteboard/board-follow';
import { BoardPanel } from '../whiteboard/board-panel';
import { DocumentConnecting } from './document-load-state';
import { PersonalToolsPanel } from './personal-tools-panel';
import { ProgrammingPanel } from './programming-panel';
import { ResizableCallPanel } from './resizable-call-panel';
import { CallPanelHeader } from '../tools/tool-ui';

const DocumentPanel = lazy(() =>
  retryClientChunkLoad(() => import('./document-panel')).then(
    ({ DocumentPanel }) => ({ default: DocumentPanel })
  )
);

type ProgrammingProps = ComponentProps<typeof ProgrammingPanel>;

export function accountGatedCollaboration(
  requiresAccount: boolean,
  showProgramming: boolean,
  showDocument: boolean,
  programming: ProgrammingProps | null,
  document: ComponentProps<typeof DocumentPanel> | null,
  board: {
    show: boolean;
    /** Guests may open it (`whiteboardPolicy`); the server still decides. */
    guests?: boolean;
    props: ComponentProps<typeof BoardPanel>;
  } | null = null
) {
  if (board?.show)
    return requiresAccount && !board.guests ? (
      <AccountRequiredState />
    ) : (
      <BoardPanel {...board.props} />
    );
  if (showProgramming)
    return requiresAccount ? (
      <AccountRequiredState />
    ) : programming ? (
      <ProgrammingPanel {...programming} />
    ) : null;
  if (showDocument)
    return requiresAccount ? (
      <AccountRequiredState />
    ) : document ? (
      <Suspense fallback={<DocumentConnecting />}>
        <DocumentPanel {...document} />
      </Suspense>
    ) : null;
  return null;
}

export function CallCollaborationPane({
  activityId,
  requiresAccount,
  meetingId,
  meetingName,
  wsId,
  accountId,
  canManage,
  room,
  programmingSelection,
  guestBoard,
  onRequestDocumentAccess,
}: {
  activityId: string;
  requiresAccount: boolean;
  meetingId: string;
  meetingName: string;
  wsId: string;
  accountId: string;
  canManage: boolean;
  room: Pick<
    MeetRoomController,
    'state' | 'connectionStatus' | 'updateActivityPresence'
  >;
  programmingSelection: ProgrammingProps['selection'];
  guestBoard: boolean;
  onRequestDocumentAccess: () => Promise<unknown>;
}) {
  const { state } = room;
  const admitted = state.admission === 'admitted';
  return accountGatedCollaboration(
    requiresAccount,
    activityId === 'programming',
    activityId === 'document',
    {
      meetingId,
      wsId,
      accountId,
      canManage,
      selection: programmingSelection,
      room: {
        participants: state.participants,
        selfUserId: state.selfUserId,
        access: state.settings.programmingAccess,
      },
    },
    {
      meetingId,
      accountId,
      admitted,
      onRequestAccess: onRequestDocumentAccess,
    },
    {
      show: activityId === 'board',
      guests: guestBoard,
      props: {
        meetingId,
        accountId,
        admitted,
        meetingName,
        follow: {
          leadBoardKey: leadBoardKey(state.participants, state.selfUserId),
          connected: room.connectionStatus === 'open',
          publish: (activeBoardClaim) =>
            room.updateActivityPresence({ activeBoardClaim }),
        },
      },
    }
  );
}

export function AccountGatedPersonalDrawer({
  open,
  requiresAccount,
  accountId,
  label,
  onClose,
}: {
  open: boolean;
  requiresAccount: boolean;
  accountId: string;
  label: string;
  onClose: () => void;
}) {
  if (!open || MEETING_APP !== 'meet') return null;
  return requiresAccount || !accountId ? (
    <ResizableCallPanel label={label}>
      <AccountRequiredState />
    </ResizableCallPanel>
  ) : (
    <PersonalToolsPanel accountId={accountId} onClose={onClose} />
  );
}

/** The title and close for the transcript panel's sign-in state. */
function NotesPanelHeader({
  label,
  onClose,
}: {
  label: string;
  onClose: () => void;
}) {
  const t = useTranslations('meet.call');
  return (
    <CallPanelHeader
      icon={Captions}
      title={label}
      closeLabel={t('close_panel')}
      onClose={onClose}
    />
  );
}

export function AccountGatedNotesDrawer({
  open,
  onClose,
  requiresAccount,
  label,
  canReadNotes,
  canManage,
  shareNotesAfterMeeting,
  wsId,
  meetingId,
  ai,
}: {
  open: boolean;
  onClose: () => void;
  requiresAccount: boolean;
  label: string;
  canReadNotes: boolean;
  canManage: boolean;
  shareNotesAfterMeeting?: boolean;
  wsId: string;
  meetingId: string;
  ai: ComponentProps<typeof MeetingAiPanel>['ai'];
}) {
  if (!open) return null;
  if (requiresAccount)
    return (
      <ResizableCallPanel label={label} onClose={onClose}>
        <NotesPanelHeader label={label} onClose={onClose} />
        <AccountRequiredState />
      </ResizableCallPanel>
    );
  if (!canReadNotes) return null;
  return (
    <ResizableCallPanel label={label} onClose={onClose}>
      <MeetingAiPanel
        ai={ai}
        inCall
        onClose={onClose}
        settings={
          canManage ? (
            <NotesSharingControl
              wsId={wsId}
              meetingId={meetingId}
              initialEnabled={shareNotesAfterMeeting}
              variant="row"
            />
          ) : undefined
        }
      />
    </ResizableCallPanel>
  );
}
