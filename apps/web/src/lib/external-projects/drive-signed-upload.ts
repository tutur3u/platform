import { posix } from 'node:path';
import {
  createWorkspaceStorageHeldUpload,
  finishWorkspaceStorageHeldUpload,
  sweepWorkspaceStorageHeldUploads,
} from '@tuturuuu/storage-core/workspace-storage-held-upload';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { sanitizeFilename } from '@tuturuuu/utils/storage-path';
import { readWorkspaceSecretValues } from '@tuturuuu/utils/workspace-secrets/read';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { checkRateLimitRedis } from '@/lib/rate-limit';
import { externalProjectSignedReadPath } from './signed-read-path';

/**
 * Signed Drive uploads are on for every workspace with a linked project. This
 * workspace setting is the off switch: any value but `true` or the id of the
 * linked project turns them off. The `ENABLE_` prefix keeps it a plain
 * setting; any other name counts as a credential and is stored encrypted.
 */
export const DRIVE_SIGNED_UPLOADS_SETTING =
  'ENABLE_EXTERNAL_PROJECT_DRIVE_SIGNED_UPLOADS';
export const DRIVE_SIGNED_UPLOAD_MAX_BYTES = 50 * 1024 * 1024;
/** Per workspace and minute. A finish may read the whole file, and may be repeated. */
const PER_MINUTE = { confirm: 15, issue: 5 };

const EXTENSIONS = {
  'application/pdf': ['.pdf'],
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
  'image/webp': ['.webp'],
};

const file = {
  contentType: z.enum([
    'application/pdf',
    'image/jpeg',
    'image/png',
    'image/webp',
  ]),
  filename: z.string().min(1).max(255),
  path: z.string().max(1024),
  size: z.number().int().min(1),
};
const schema = z.discriminatedUnion('signedUpload', [
  z.strictObject({ ...file, signedUpload: z.literal('issue') }),
  z.strictObject({
    ...file,
    sha256: z.string().refine((value) => {
      const bytes = Buffer.from(value, 'base64');
      return bytes.length === 32 && bytes.toString('base64') === value;
    }),
    signedUpload: z.literal('confirm'),
    uploadId: z.string().max(64),
  }),
]);

type Access = {
  admin: unknown;
  binding: { adapter?: string | null; canonical_id?: string | null };
  normalizedWorkspaceId: string;
};

export function isDriveSignedUpload(body: unknown) {
  return typeof body === 'object' && body !== null && 'signedUpload' in body;
}

function reply(status: number, body: object) {
  return NextResponse.json(body, {
    headers: { 'Cache-Control': 'private, no-store' },
    status,
  });
}

/** The caller must already hold the project's `manage` access. */
export async function handleDriveSignedUpload(access: Access, body: unknown) {
  const { adapter, canonical_id: project } = access.binding;
  const wsId = access.normalizedWorkspaceId;
  const settings = await readWorkspaceSecretValues(
    access.admin as TypedSupabaseClient,
    wsId,
    [DRIVE_SIGNED_UPLOADS_SETTING]
  );
  if (
    !adapter ||
    !project ||
    settings.some(({ value }) => value !== 'true' && value !== project)
  )
    return reply(404, { error: 'Signed uploads are not enabled' });

  const parsed = schema.safeParse(body);
  if (!parsed.success) return reply(400, { error: 'Invalid upload body' });
  const { contentType, filename, path, size } = parsed.data;
  if (size > DRIVE_SIGNED_UPLOAD_MAX_BYTES)
    return reply(413, { error: 'File size exceeds 50 MB limit' });
  const relative = path ? `${path}/${filename}` : filename;
  const prefix = posix.join('external-projects', adapter);
  const target = `${prefix}/${relative}`;
  // The exact name or nothing: a cleaned-up name would be another file.
  if (
    sanitizeFilename(filename) !== filename ||
    !EXTENSIONS[contentType].includes(posix.extname(filename).toLowerCase()) ||
    externalProjectSignedReadPath(prefix, relative) !== target
  )
    return reply(400, { error: 'Invalid path' });

  const step = parsed.data.signedUpload;
  const limit = await checkRateLimitRedis(
    `external-drive:signed-upload:${step}:${wsId}`,
    { maxRequests: PER_MINUTE[step], windowMs: 60_000 },
    { failClosed: true }
  );
  if (limit.unavailable) return reply(503, { error: 'Upload unavailable' });
  if (!limit.allowed) {
    const response = reply(429, { error: 'Too many uploads. Try again soon.' });
    response.headers.set(
      'Retry-After',
      String(Math.max(1, limit.reset - Math.floor(Date.now() / 1000)))
    );
    return response;
  }
  if (parsed.data.signedUpload === 'confirm') {
    const { sha256, uploadId } = parsed.data;
    const state = await finishWorkspaceStorageHeldUpload(
      wsId,
      target,
      uploadId,
      { contentType, sha256, size }
    );
    if (state === 'stored') return reply(200, { data: { path: relative } });
    if (state === 'missing') return reply(404, { error: 'File not found' });
    return state === 'exists'
      ? reply(409, { error: 'A file with this name already exists' })
      : reply(422, { error: 'The file that arrived is not the one announced' });
  }

  await sweepWorkspaceStorageHeldUploads(wsId);
  return reply(200, {
    data: await createWorkspaceStorageHeldUpload(wsId, target, {
      contentType,
      size,
    }),
  });
}
