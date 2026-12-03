import { verifyMeetChatUploadCleanupCredential } from '@tuturuuu/realtime/meet/service-credential';
import { deleteWorkspaceStorageObjectByPath } from '@tuturuuu/storage-core/workspace-storage-provider';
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
export async function deleteClaimedChatUploads(request: Request) {
  const claims = verifyCredential(request);
  const body = await readBody(request);
  if (claims.roomId !== body.roomId) throw new ChatUploadCleanupError(403);
  const acked: string[] = [];
  for (const item of body.items) {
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
