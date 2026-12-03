import { verifyMeetChatUploadCleanupCredential } from '@tuturuuu/realtime/meet/service-credential';
import { deleteWorkspaceStorageObjectByPath } from '@tuturuuu/storage-core/workspace-storage-provider';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { z } from 'zod';
import { getMeetRealtimeTokenSecret } from '../lib/realtime-token-secret';

const MAX_ITEMS = 20;
const MAX_BYTES = 16 * 1024;

const bodySchema = z
  .object({
    roomId: z.string().min(1).max(200),
    items: z
      .array(
        z
          .object({
            generation: z.uuid(),
            path: z.string().trim().min(1).max(1024),
            storageWsId: z.uuid(),
          })
          .strict()
      )
      .max(MAX_ITEMS),
  })
  .strict();

class ChatUploadCleanupError extends Error {
  constructor(readonly status: number) {
    super('Meet chat upload cleanup failed');
  }
}

function verifyCredential(request: Request) {
  const header = request.headers.get('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) throw new ChatUploadCleanupError(401);
  const claims = verifyMeetChatUploadCleanupCredential(
    token,
    getMeetRealtimeTokenSecret()
  );
  if (!claims) throw new ChatUploadCleanupError(401);
  return claims;
}

async function readBody(request: Request) {
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (declared > MAX_BYTES) throw new ChatUploadCleanupError(413);
  const bytes = await request.arrayBuffer().catch(() => null);
  if (!bytes) throw new ChatUploadCleanupError(400);
  if (bytes.byteLength > MAX_BYTES) throw new ChatUploadCleanupError(413);
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new ChatUploadCleanupError(400);
  }
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) throw new ChatUploadCleanupError(400);
  return parsed.data;
}

/**
 * Deletes the exact keys a room alarm claims. A generation is acknowledged
 * only after that key's delete resolves. A missing object still resolves:
 * the provider delete is idempotent.
 */
const uuidPattern =
  '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const chatKey = new RegExp(
  `^Meet/(${uuidPattern})/Chat/(${uuidPattern})\\.(${uuidPattern})\\.([a-z0-9]+)$`
);

/** The meeting id is the second segment of a `workspace:meeting` room name. */
export function meetingIdFromRoom(roomId: string) {
  const [workspaceId, meetingId, ...rest] = roomId.split(':');
  if (rest.length || !workspaceId || !meetingId) return undefined;
  return z.uuid().safeParse(meetingId).success ? meetingId : undefined;
}

/**
 * A cleanup item may name only this room's chat key in the meeting creator's
 * personal workspace. Anything else is ignored.
 */
export function chatUploadCleanupItemAllowed(
  roomId: string,
  item: { generation: string; path: string; storageWsId: string },
  workspaceId: string
) {
  const meetingId = meetingIdFromRoom(roomId);
  if (!meetingId || item.storageWsId !== workspaceId) return false;
  const match = chatKey.exec(item.path);
  if (!match) return false;
  // `Meet` and `Chat` stay case-sensitive. Only the UUID segments ignore case.
  return (
    match[1]?.toLowerCase() === meetingId.toLowerCase() &&
    match[3]?.toLowerCase() === item.generation.toLowerCase()
  );
}

async function creatorWorkspace(roomId: string) {
  const meetingId = meetingIdFromRoom(roomId);
  if (!meetingId) throw new ChatUploadCleanupError(403);
  const db = await createAdminClient({ noCookie: true });
  const meeting = await db
    .from('workspace_meetings')
    .select('creator_id')
    .eq('id', meetingId)
    .maybeSingle();
  if (meeting.error || !meeting.data?.creator_id)
    throw new ChatUploadCleanupError(403);
  const workspace = await db
    .from('workspaces')
    .select('id, deleted')
    .eq('creator_id', meeting.data.creator_id)
    .eq('personal', true)
    .maybeSingle();
  if (workspace.error || !workspace.data || workspace.data.deleted === true)
    throw new ChatUploadCleanupError(403);
  return workspace.data.id;
}

export async function deleteClaimedChatUploads(request: Request) {
  const claims = verifyCredential(request);
  const body = await readBody(request);
  if (claims.roomId !== body.roomId) throw new ChatUploadCleanupError(403);
  const workspaceId = await creatorWorkspace(claims.roomId);
  const acked: string[] = [];
  for (const item of body.items) {
    if (!chatUploadCleanupItemAllowed(claims.roomId, item, workspaceId))
      continue;
    try {
      await deleteWorkspaceStorageObjectByPath(item.storageWsId, item.path);
      acked.push(item.generation);
    } catch (error) {
      console.warn('Meet chat upload delete failed', error);
    }
  }
  return acked;
}

export function chatUploadCleanupResponse(error: unknown) {
  const status = error instanceof ChatUploadCleanupError ? error.status : 500;
  if (status >= 500) console.warn('Meet chat upload cleanup failed', error);
  return Response.json({ error: 'cleanup_failed' }, { status });
}
