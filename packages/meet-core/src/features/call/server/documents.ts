import 'server-only';
import { channelTicketSchema } from '@tuturuuu/realtime/channels';
import {
  meetRoomAccountAlias,
  sealChannelOwner,
} from '@tuturuuu/realtime/core/opaque-ids';
import { signRealtimePayload } from '@tuturuuu/realtime/core/token';
import {
  meetingDocumentTopic,
  ROOM_DOCUMENT_PRIMARY_TAB_ID,
  type RoomDocumentAccess,
  type RoomDocumentTab,
  type readRoomDocuments,
  roomDocumentKindSchema,
  roomDocumentsForViewer,
  roomDocumentTabIdSchema,
  roomDocumentTitleSchema,
} from '@tuturuuu/realtime/meet';
import {
  AccountServiceError,
  accountPrivateRpc,
} from '@tuturuuu/utils/account-benefits-server';
import { z } from 'zod';
import { MeetCallAccessError } from '../lib/call-access';
import { isOutsideMeetViewer } from './outside-viewer';
import {
  callRoomService,
  MeetRoomServiceError,
  type SignedInMeetCallAccess,
} from './room-service';

type Access = SignedInMeetCallAccess;
export type MeetingDocuments = ReturnType<typeof readRoomDocuments>;

export function channelEndpoint() {
  const configured = process.env.CLOUDFLARE_CHANNELS_URL?.trim();
  let endpoint: URL;
  try {
    endpoint = new URL(
      configured || 'wss://meet-realtime.tuturuuu.com/channels'
    );
  } catch {
    throw new MeetCallAccessError(503, 'Realtime unavailable');
  }
  if (
    endpoint.protocol !== 'wss:' &&
    !(
      process.env.NODE_ENV !== 'production' &&
      endpoint.protocol === 'ws:' &&
      ['127.0.0.1', 'localhost'].includes(endpoint.hostname)
    )
  )
    throw new MeetCallAccessError(503, 'Realtime unavailable');
  endpoint.pathname = '/channels';
  endpoint.search = '';
  endpoint.hash = '';
  return endpoint;
}

export function readMeetingDocuments(access: Access) {
  // The room authority proves lifecycle and admission before any tab is listed.
  return callRoomService<MeetingDocuments>(access, {
    action: 'documents.read',
  });
}

function realtimeSecret() {
  return process.env.MEET_REALTIME_TOKEN_SECRET?.trim() || undefined;
}

/** The call socket's room id; aliases match across presence, chat and documents. */
function aliasRoom(access: Access) {
  return `${access.meeting.ws_id}:${access.meeting.id}`;
}

/**
 * Tab state as this viewer may read it. Signed-in people outside the workspace
 * (lobby admission) receive the room alias in place of other people's account
 * ids; the host and workspace members receive the state unchanged.
 */
export function meetingDocumentsForViewer(
  access: Access,
  documents: MeetingDocuments
) {
  const secret = realtimeSecret();
  return roomDocumentsForViewer(
    documents,
    {
      accountId: access.user.id,
      seesAccountIds: !isOutsideMeetViewer(access),
    },
    (accountId) =>
      secret
        ? meetRoomAccountAlias(secret, aliasRoom(access), accountId)
        : undefined
  );
}

export async function readMeetingDocumentsForViewer(access: Access) {
  const [documents, documentAccess] = await Promise.all([
    readMeetingDocuments(access),
    meetingDocumentAccess(access),
  ]);
  return {
    ...meetingDocumentsForViewer(access, documents),
    access: documentAccess,
  };
}

/** Resolves the channel identity a tab's ticket and Mira's frames must carry. */
export async function meetingDocumentChannel(access: Access, tabId: string) {
  if (tabId === ROOM_DOCUMENT_PRIMARY_TAB_ID) {
    // A signed room read proves lifecycle and admission before any document lookup.
    await callRoomService(access, { action: 'programming.read' });
    const document = await accountPrivateRpc<{
      documentId: string;
      revision: number;
      state: number[];
    }>('read_meeting_document', { p_meeting_id: access.meeting.id }).catch(
      (error: unknown) => {
        // The service-role database check is separate from the participant's
        // room authorization. Its denial is a document-service failure.
        if (error instanceof AccountServiceError && error.status === 403)
          throw new MeetCallAccessError(503, 'Document storage is unavailable');
        throw error;
      }
    );
    return {
      ...document,
      topic: meetingDocumentTopic(access.meeting.id, tabId),
    };
  }
  const documents = await readMeetingDocuments(access);
  if (!documents.tabs.some((tab: RoomDocumentTab) => tab.id === tabId))
    throw new MeetCallAccessError(404, 'Document not found');
  // Tab content lives in its channel room; the join replays it on connect.
  return {
    documentId: tabId,
    revision: 0,
    state: [] as number[],
    topic: meetingDocumentTopic(access.meeting.id, tabId),
  };
}

/**
 * Whether this participant edits or only reads meeting documents, as the room
 * decides from host status, workspace membership and media role. A room that
 * predates the access command refuses it with 400; then only the host and
 * workspace members edit. Any other answer reads only.
 */
export async function meetingDocumentAccess(
  access: Access
): Promise<RoomDocumentAccess> {
  try {
    const result = await callRoomService<{ access?: unknown }>(access, {
      action: 'documents.access',
    });
    return result.access === 'edit' ? 'edit' : 'view';
  } catch (error) {
    if (!(error instanceof MeetRoomServiceError && error.status === 400))
      throw error;
  }
  return access.isHost || access.canReadWorkspace ? 'edit' : 'view';
}

export async function joinMeetingDocument(
  access: Access,
  tabId: string = ROOM_DOCUMENT_PRIMARY_TAB_ID
) {
  const secret = realtimeSecret();
  if (!secret) throw new MeetCallAccessError(503, 'Realtime unavailable');
  const [{ topic, ...document }, documentAccess] = await Promise.all([
    meetingDocumentChannel(access, tabId),
    meetingDocumentAccess(access),
  ]);
  const role = documentAccess === 'edit' ? 'editor' : 'viewer';
  // Everyone in the channel is known by the room alias, because presence and
  // cursors reach every participant. The ticket is readable by its holder, so
  // an outside viewer's names the owner only sealed; the host's and members'
  // name the owner plainly, which channel rooms of every version accept.
  const participantId = meetRoomAccountAlias(
    secret,
    aliasRoom(access),
    access.user.id
  );
  const ticket = channelTicketSchema.parse({
    aud: 'tuturuuu.channels',
    kind: 'join',
    topic,
    userId: participantId,
    ...(isOutsideMeetViewer(access)
      ? {
          ownerSeal: sealChannelOwner(secret, topic, access.meeting.creator_id),
        }
      : { ownerId: access.meeting.creator_id }),
    documentId: document.documentId,
    version: document.revision,
    role,
    exp: Math.floor(Date.now() / 1000) + 60,
  });
  return {
    ...document,
    tabId,
    endpoint: channelEndpoint().toString(),
    token: signRealtimePayload(ticket, secret),
    role,
    user: {
      id: participantId,
      user_metadata: { display_name: access.displayName },
    },
  };
}

export function readDocumentTabParam(request: Request) {
  const value = new URL(request.url).searchParams.get('tab');
  if (value === null) return ROOM_DOCUMENT_PRIMARY_TAB_ID;
  const parsed = roomDocumentTabIdSchema.safeParse(value);
  if (!parsed.success) throw new MeetCallAccessError(400, 'Invalid document');
  return parsed.data;
}

/** Browser commands; Mira presence and edit records are never accepted here. */
export const meetingDocumentCommandSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('create'),
      kind: roomDocumentKindSchema,
      title: roomDocumentTitleSchema.optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('rename'),
      tabId: roomDocumentTabIdSchema,
      title: roomDocumentTitleSchema.nullable(),
    })
    .strict(),
  z.object({ action: z.literal('close'), tabId: z.uuid() }).strict(),
  z
    .object({
      action: z.literal('review'),
      editId: z.uuid(),
      decision: z.enum(['accepted', 'reverted']),
    })
    .strict(),
]);
export type MeetingDocumentCommand = z.infer<
  typeof meetingDocumentCommandSchema
>;

export async function runMeetingDocumentCommand(
  access: Access,
  command: MeetingDocumentCommand
) {
  const room =
    command.action === 'create'
      ? {
          action: 'documents.create',
          tab: {
            id: crypto.randomUUID(),
            kind: command.kind,
            ...(command.title ? { title: command.title } : {}),
          },
        }
      : command.action === 'rename'
        ? {
            action: 'documents.rename',
            tabId: command.tabId,
            title: command.title,
          }
        : command.action === 'close'
          ? { action: 'documents.close', tabId: command.tabId }
          : {
              action: 'documents.mira.review',
              editId: command.editId,
              decision: command.decision,
            };
  // The room refuses every change from read-only participants.
  return {
    ...meetingDocumentsForViewer(
      access,
      await callRoomService<MeetingDocuments>(access, room)
    ),
    access: 'edit' as const,
  };
}
