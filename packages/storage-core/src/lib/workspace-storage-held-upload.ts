import 'server-only';

import { createHash, randomUUID } from 'node:crypto';
import { createDynamicAdminClient } from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { encodeStoragePath } from '@tuturuuu/utils/storage-path';
import { WorkspaceStorageError } from './storage-download-error';
import { WORKSPACE_STORAGE_PROVIDER_SUPABASE } from './workspace-storage-config';
import {
  buildWorkspaceStorageKey,
  normalizeRelativePath,
} from './workspace-storage-keys';
import { assertWorkspaceStoragePathAllowed } from './workspace-storage-path-access';
import { resolveWorkspaceStorageConfig } from './workspace-storage-provider-config';
import { getWorkspaceStorageOverviewForProvider } from './workspace-storage-read';
import { HELD_UPLOAD_FOLDER } from './workspace-storage-roots';
import { findSupabaseStorageObject } from './workspace-storage-supabase';
import { ensureWorkspaceCapacity } from './workspace-storage-upload';

/**
 * A signed Supabase link fixes the path and refuses to overwrite, but not the
 * size, type or content. So a direct upload lands here first, under the
 * service-only `.tuturuuu` root that Drive, signed reads and RLS keep closed.
 * Only a file that matches what was announced is moved to its real path.
 */
export { HELD_UPLOAD_FOLDER };
/** Supabase fixes this; a link that lives longer is not handed out. */
const LINK_SECONDS = 2 * 60 * 60;
const MINUTE = 60_000;
/** No new check starts after this, so clean-up never meets a running one. */
const FINISH_WITHIN_MS = LINK_SECONDS * 1000 + 10 * MINUTE;
/** Links are dead by then, and so is an upload that began on the last second. */
const SWEEP_AFTER_MS = LINK_SECONDS * 1000 + 60 * MINUTE;
const READ_TIMEOUT_MS = MINUTE;
const SWEEP_LIMIT = 100;
const UPLOAD_ID =
  /^(\d{13})-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

export type HeldUpload = {
  contentType: string;
  /** Base64 SHA-256 of the bytes. */
  sha256: string;
  size: number;
};
export type HeldUploadResult = 'different' | 'exists' | 'missing' | 'stored';

const SIGNATURES: Record<string, (head: Buffer) => boolean> = {
  'application/pdf': (head) => head.toString('latin1', 0, 5) === '%PDF-',
  'image/jpeg': (head) => head.toString('hex', 0, 3) === 'ffd8ff',
  'image/png': (head) => head.toString('hex', 0, 8) === '89504e470d0a1a0a',
  'image/webp': (head) =>
    head.toString('latin1', 0, 4) === 'RIFF' &&
    head.toString('latin1', 8, 12) === 'WEBP',
};

const unavailable = () =>
  new WorkspaceStorageError('Signed uploads are unavailable', 503);

/** When a held upload was started, or null for a name this module never makes. */
function startedAt(uploadId: string) {
  const match = UPLOAD_ID.exec(uploadId);
  return match ? Number(match[1]) : null;
}

async function openBucket() {
  const supabase = (await createDynamicAdminClient()) as TypedSupabaseClient;
  return { bucket: supabase.storage.from('workspaces'), supabase };
}
type Bucket = Awaited<ReturnType<typeof openBucket>>['bucket'];

async function openTarget(wsId: string, path: string) {
  const relative = normalizeRelativePath(path);
  if (!relative || relative !== path)
    throw new WorkspaceStorageError('Invalid path', 400);
  assertWorkspaceStoragePathAllowed(wsId, relative);
  const { provider } = await resolveWorkspaceStorageConfig(wsId);
  if (provider !== WORKSPACE_STORAGE_PROVIDER_SUPABASE) throw unavailable();
  return {
    ...(await openBucket()),
    target: buildWorkspaceStorageKey(wsId, relative),
  };
}

/** Null when there is no such file. Any other failure is not an answer. */
async function readInfo(bucket: Bucket, key: string) {
  const { data, error } = await bucket.info(encodeStoragePath(key));
  if (data?.id) return data;
  const status = error && 'status' in error ? Number(error.status) : 0;
  const code =
    error && 'statusCode' in error ? String(error.statusCode) : undefined;
  if (error && (status === 404 || code === '404')) return null;
  throw unavailable();
}

/** Reads the file in pieces: it never needs memory for more than one of them. */
async function matches(bucket: Bucket, key: string, upload: HeldUpload) {
  const { data, error } = await bucket
    .download(encodeStoragePath(key), undefined, {
      cache: 'no-store',
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    })
    .asStream();
  if (error || !data) throw unavailable();
  const hash = createHash('sha256');
  let head = Buffer.alloc(0);
  let size = 0;
  const reader = data.getReader();
  while (true) {
    const { done, value } = await reader.read().catch(() => {
      throw unavailable();
    });
    if (done) break;
    size += value.byteLength;
    if (size > upload.size) {
      await reader.cancel().catch(() => undefined);
      return false;
    }
    if (head.length < 12)
      head = Buffer.concat([head, value.subarray(0, 12 - head.length)]);
    hash.update(value);
  }
  // A read that broke off early is not proof of a wrong file.
  if (size < upload.size) throw unavailable();
  return (
    hash.digest('base64') === upload.sha256 &&
    (SIGNATURES[upload.contentType]?.(head) ?? false)
  );
}

/** What went wrong, never a file name or a message that could hold one. */
function reason(error: unknown) {
  const { name, status } = (error ?? {}) as { name?: string; status?: number };
  return { name: name ?? 'unknown', status: status ?? null };
}

async function remove(bucket: Bucket, wsId: string, keys: string[]) {
  const { error } = await bucket.remove(keys);
  if (!error) return true;
  console.error('Held Drive upload was not removed', {
    count: keys.length,
    reason: reason(error),
    wsId,
  });
  return false;
}

/** The signed token must refuse overwrites and end when clean-up expects it. */
function isSafeToken(token: string, key: string) {
  try {
    const claims = JSON.parse(
      Buffer.from(token.split('.')[1] ?? '', 'base64url').toString()
    );
    return (
      claims.upsert !== true &&
      claims.url === `workspaces/${key}` &&
      typeof claims.exp === 'number' &&
      claims.exp * 1000 <= Date.now() + LINK_SECONDS * 1000 + MINUTE
    );
  } catch {
    return false;
  }
}

/** A link for one new file in the holding area, meant for `path`. */
export async function createWorkspaceStorageHeldUpload(
  wsId: string,
  path: string,
  upload: Pick<HeldUpload, 'contentType' | 'size'>
) {
  const { bucket, supabase, target } = await openTarget(wsId, path);
  if (await findSupabaseStorageObject(supabase, target))
    throw new WorkspaceStorageError('File already exists.', 409);
  // Counts everything in the workspace, held files included.
  await ensureWorkspaceCapacity(wsId, upload.size, {
    fullPath: target,
    provider: WORKSPACE_STORAGE_PROVIDER_SUPABASE,
  });
  const uploadId = `${Date.now()}-${randomUUID()}`;
  const key = buildWorkspaceStorageKey(
    wsId,
    `${HELD_UPLOAD_FOLDER}/${uploadId}`
  );
  const { data, error } = await bucket.createSignedUploadUrl(key, {
    upsert: false,
  });
  if (error || !data || !isSafeToken(data.token, key)) throw unavailable();
  return {
    headers: { 'Content-Type': upload.contentType },
    signedUrl: data.signedUrl,
    uploadId,
  };
}

/**
 * Checks the held file and moves it to `path`. Anything but the announced file
 * is deleted. Repeating a finished call answers `stored` again.
 */
export async function finishWorkspaceStorageHeldUpload(
  wsId: string,
  path: string,
  uploadId: string,
  upload: HeldUpload
): Promise<HeldUploadResult> {
  const started = startedAt(uploadId);
  if (started === null)
    throw new WorkspaceStorageError('Invalid upload id', 400);
  const { bucket, target } = await openTarget(wsId, path);
  const key = buildWorkspaceStorageKey(
    wsId,
    `${HELD_UPLOAD_FOLDER}/${uploadId}`
  );
  const hasShape = (info: { contentType?: string; size?: number }) =>
    info.size === upload.size && info.contentType === upload.contentType;

  const held = await readInfo(bucket, key);
  if (!held) {
    // Perhaps an earlier call moved it and its answer was lost.
    const stored = await readInfo(bucket, target);
    if (!stored) return 'missing';
    return hasShape(stored) && (await matches(bucket, target, upload))
      ? 'stored'
      : 'exists';
  }
  if (Date.now() - started > FINISH_WITHIN_MS) return 'missing';
  if (!hasShape(held) || !(await matches(bucket, key, upload))) {
    await remove(bucket, wsId, [key]);
    return 'different';
  }
  // Every upload is already stored when it is counted here, and the count cannot
  // miss a file that is being moved (storage-analytics.ts). So of two uploads that
  // only fit one by one, at most one can pass.
  const { storageLimit, totalSize } =
    await getWorkspaceStorageOverviewForProvider(
      wsId,
      WORKSPACE_STORAGE_PROVIDER_SUPABASE,
      true
    );
  // A limit that could not be read comes back as 0. That is no answer: keep the file.
  if (storageLimit <= 0) throw unavailable();
  if (totalSize > storageLimit) {
    // Another call for this same upload may have moved it already.
    if ((await readInfo(bucket, target))?.id === held.id) return 'stored';
    await remove(bucket, wsId, [key]);
    throw new WorkspaceStorageError('Workspace storage limit exceeded.', 413);
  }
  const { error } = await bucket.move(key, target);
  if (error) {
    // Refused because the name is taken, or unknown: the target decides.
    const stored = await readInfo(bucket, target);
    if (!stored) throw unavailable();
    if (stored.id !== held.id) {
      await remove(bucket, wsId, [key]);
      return 'exists';
    }
  }
  // A move keeps the object's id. Another id means the held file was replaced
  // after it was checked.
  const moved = await readInfo(bucket, target);
  if (moved?.id === held.id && hasShape(moved)) return 'stored';
  // The same id with another size or type is somebody's new version of the file.
  if (moved && moved.id !== held.id && !error)
    await remove(bucket, wsId, [target]);
  throw unavailable();
}

/**
 * Deletes held files whose link is dead. It touches only names this module
 * made, directly in the holding folder, and never throws.
 */
export async function sweepWorkspaceStorageHeldUploads(wsId: string) {
  try {
    const { bucket } = await openBucket();
    const folder = buildWorkspaceStorageKey(wsId, HELD_UPLOAD_FOLDER);
    const { data, error } = await bucket.list(folder, {
      limit: SWEEP_LIMIT,
      // Names start with the time, so the oldest come first.
      sortBy: { column: 'name', order: 'asc' },
    });
    if (error) throw error;
    const now = Date.now();
    const old = (time: number) => now - time > SWEEP_AFTER_MS;
    const expired = (data ?? []).filter(({ id, name, created_at }) => {
      const started = startedAt(name);
      return (
        id &&
        started !== null &&
        old(started) &&
        // A slow upload may have ended long after it began.
        now - Date.parse(created_at ?? '') > 60 * MINUTE
      );
    });
    if (!expired.length) return 0;
    const keys = expired.map(({ name }) => `${folder}/${name}`);
    return (await remove(bucket, wsId, keys)) ? keys.length : 0;
  } catch (error) {
    console.error('Held Drive uploads were not cleaned up', {
      reason: reason(error),
      wsId,
    });
    return 0;
  }
}
