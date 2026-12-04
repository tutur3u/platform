import type { programmingDocumentSnapshot } from '@tuturuuu/realtime/collaboration/server';
import { serviceRequestHeaders } from '../../../packages/realtime/src/core/service-request';
import { signRealtimePayload } from '../../../packages/realtime/src/core/token';

export async function collaborationFileHashes(
  files: { path: string; content: string }[]
) {
  return Object.fromEntries(
    await Promise.all(
      files.map(async (file) => [
        file.path,
        Buffer.from(
          await crypto.subtle.digest(
            'SHA-256',
            new TextEncoder().encode(file.content)
          )
        ).toString('hex'),
      ])
    )
  );
}

/**
 * Commits the room's files to Drive through the platform checkpoint route,
 * sending only files whose hash changed since the last saved revision.
 */
export async function sendCollaborationCheckpoint({
  metadata,
  secret,
  baseUrl,
  snapshot,
  kind,
  runId,
  runnerId,
  executionMeetingId,
}: {
  metadata: {
    roomId: string;
    resourceId: string;
    meetingId?: string;
    ownerId: string;
    revision: number;
    fileHashes: Record<string, string>;
  };
  secret: string;
  baseUrl: string;
  snapshot: ReturnType<typeof programmingDocumentSnapshot>;
  kind: 'checkpoint' | 'runner-files';
  runId?: string;
  runnerId?: string;
  executionMeetingId?: string;
}) {
  const hashes = await collaborationFileHashes(snapshot.files);
  const token = signRealtimePayload(
    {
      aud: 'tuturuuu.collaboration',
      kind,
      runId,
      runnerId,
      executionMeetingId,
      roomId: metadata.roomId,
      resourceId: metadata.resourceId,
      resource: 'playground',
      meetingId: metadata.meetingId,
      ownerId: metadata.ownerId,
      userId: metadata.ownerId,
      role: 'owner',
      displayName: 'Checkpoint',
      exp: Math.floor(Date.now() / 1000) + 30,
    },
    secret
  );
  const base = new URL(baseUrl);
  if (
    base.protocol !== 'https:' &&
    !['localhost', '127.0.0.1'].includes(base.hostname)
  )
    throw new Error('Invalid checkpoint origin');
  const response = await fetch(
    new URL('/api/v1/realtime/programming/checkpoint', base),
    {
      method: 'POST',
      headers: serviceRequestHeaders(token),
      body: JSON.stringify({
        files: snapshot.files.filter(
          (file) => metadata.fileHashes?.[file.path] !== hashes[file.path]
        ),
        paths: snapshot.files.map((file) => file.path),
        command: snapshot.command,
        revision: metadata.revision,
      }),
      signal: AbortSignal.timeout(30000),
      redirect: 'manual',
    }
  );
  if (!response.ok) throw new Error('Drive checkpoint rejected');
  const saved = (await response.json()) as {
    revision: number;
    runComplete?: boolean;
  };
  if (
    !Number.isSafeInteger(saved.revision) ||
    saved.revision < metadata.revision
  )
    throw new Error('Invalid checkpoint revision');
  return saved;
}
