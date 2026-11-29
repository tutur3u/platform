import {
  deleteWorkspaceStorageObjectByPath,
  uploadWorkspaceStorageFileDirect,
} from '@tuturuuu/storage-core/workspace-storage-provider';
import { generateRandomUUID } from '@tuturuuu/utils/uuid-helper';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { ExternalProjectImportJob, Json } from '@tuturuuu/types';
import { type Dispatcher, fetch as undiciFetch } from 'undici';
import { invalidateWorkspaceExternalProjectCache } from './cache';
import {
  MAX_MANAGED_ASSET_IMPORT_JOB_ASSETS,
  sanitizeManagedAssetImportFailureMessage,
} from './managed-asset-import-limits';
import {
  closeManagedAssetDispatcher,
  createManagedAssetPinnedDispatcher,
  type ManagedAssetResolver,
  resolveSafeManagedAssetAddress,
} from './managed-asset-url-policy';
import {
  MALFORMED_IMAGE_MESSAGE,
  sanitizeExternalProjectUpload,
} from './upload-sanitize';

type AdminDb = TypedSupabaseClient;
const MAX_IMPORT_BYTES = 25 * 1024 * 1024;
const MAX_REDIRECTS = 4;
const IMPORT_TIMEOUT_MS = 15_000;
const IMPORT_BATCH_SIZE = 5;
const IMPORT_CONCURRENCY = 3;
const IMPORT_LEASE_MS = 5 * 60 * 1000;

type ImportFailure = { assetId: string; message: string };
type ManagedAssetImportReport = {
  assetIds: string[];
  failures: ImportFailure[];
  processedAssetIds: string[];
  total: number;
};

export class ManagedAssetImportValidationError extends Error {}

function isAllowedContentType(value: string) {
  const type = value.split(';')[0]?.trim().toLowerCase() ?? '';
  return (
    /^(image|audio|video)\//.test(type) ||
    ['application/octet-stream', 'application/pdf', 'application/zip'].includes(
      type
    )
  );
}

export interface ManagedAssetFetchDependencies {
  createDispatcher?: typeof createManagedAssetPinnedDispatcher;
  fetchImpl?: (
    input: URL,
    init: {
      dispatcher: Dispatcher;
      headers: Record<string, string>;
      redirect: 'manual';
      signal: AbortSignal;
    }
  ) => Promise<Pick<Response, 'body' | 'headers' | 'ok' | 'status'>>;
  resolveHost?: ManagedAssetResolver;
}

export async function fetchManagedAsset(
  sourceUrl: string,
  dependencies: ManagedAssetFetchDependencies = {}
) {
  let current = new URL(sourceUrl);
  const createDispatcher =
    dependencies.createDispatcher ?? createManagedAssetPinnedDispatcher;
  const fetchImpl =
    dependencies.fetchImpl ??
    (undiciFetch as unknown as NonNullable<
      ManagedAssetFetchDependencies['fetchImpl']
    >);

  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
    const address = await resolveSafeManagedAssetAddress(
      current,
      dependencies.resolveHost
    );
    const dispatcher = createDispatcher(address);

    try {
      const response = await fetchImpl(current, {
        dispatcher,
        headers: { Accept: 'image/*,audio/*,video/*,application/octet-stream' },
        redirect: 'manual',
        signal: AbortSignal.timeout(IMPORT_TIMEOUT_MS),
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location || redirects === MAX_REDIRECTS) {
          throw new Error('Asset source exceeded the redirect limit');
        }
        current = new URL(location, current);
        continue;
      }
      if (!response.ok) {
        throw new Error(`Asset source returned HTTP ${response.status}`);
      }

      const contentType = response.headers.get('content-type') ?? '';
      if (!isAllowedContentType(contentType)) {
        throw new Error(
          `Unsupported asset content type: ${contentType || 'unknown'}`
        );
      }
      const contentLength = Number(response.headers.get('content-length'));
      if (Number.isFinite(contentLength) && contentLength > MAX_IMPORT_BYTES) {
        throw new Error('Asset exceeds the 25 MiB import limit');
      }

      const buffer = await readLimitedAssetBody(response);
      return {
        buffer,
        contentType: contentType.split(';')[0] ?? contentType,
        finalUrl: current,
      };
    } finally {
      await closeManagedAssetDispatcher(dispatcher);
    }
  }

  throw new Error('Asset source exceeded the redirect limit');
}

async function readLimitedAssetBody(response: Pick<Response, 'body'>) {
  if (!response.body) throw new Error('Asset source returned an empty body');

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_IMPORT_BYTES) {
      await reader.cancel().catch(() => null);
      throw new Error('Asset exceeds the 25 MiB import limit');
    }
    chunks.push(value);
  }

  if (total === 0) throw new Error('Asset source returned an empty body');
  const buffer = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    buffer.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return buffer;
}

function safePathSegment(value: string, fallback: string) {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 100) || fallback
  );
}

function sourceFilename(url: URL, contentType: string) {
  const candidate = decodeURIComponent(
    url.pathname.split('/').pop() ?? 'asset'
  );
  const safe = safePathSegment(candidate, 'asset');
  if (safe.includes('.')) return safe;
  const extension =
    contentType.split('/')[1]?.replace(/[^a-z0-9]/g, '') || 'bin';
  return `${safe}.${extension}`;
}

function parseReport(value: Json): ManagedAssetImportReport {
  const record =
    value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const strings = (item: unknown) =>
    Array.isArray(item)
      ? item.filter((value): value is string => typeof value === 'string')
      : [];
  const failures = Array.isArray(record.failures)
    ? record.failures.filter(
        (failure): failure is ImportFailure =>
          !!failure &&
          typeof failure === 'object' &&
          typeof (failure as ImportFailure).assetId === 'string' &&
          typeof (failure as ImportFailure).message === 'string'
      )
    : [];
  const assetIds = strings(record.assetIds);
  return {
    assetIds,
    failures,
    processedAssetIds: strings(record.processedAssetIds),
    total: assetIds.length,
  };
}

export async function createManagedAssetImportJob(
  payload: {
    actorId: string;
    adapter: ExternalProjectImportJob['adapter'];
    assetIds: string[];
    canonicalProjectId: string;
    workspaceId: string;
  },
  db?: AdminDb
) {
  const admin = db ?? ((await createAdminClient()) as TypedSupabaseClient);
  const assetIds = [...new Set(payload.assetIds)];
  if (
    assetIds.length === 0 ||
    assetIds.length > MAX_MANAGED_ASSET_IMPORT_JOB_ASSETS
  ) {
    throw new ManagedAssetImportValidationError(
      `Managed asset import jobs must contain between 1 and ${MAX_MANAGED_ASSET_IMPORT_JOB_ASSETS} unique assets`
    );
  }
  const { data: assets, error: assetError } = await admin
    .from('workspace_external_project_assets')
    .select('id')
    .eq('ws_id', payload.workspaceId)
    .in('id', assetIds)
    .not('source_url', 'is', null);
  if (assetError) throw new Error(assetError.message);
  if ((assets ?? []).length !== assetIds.length) {
    throw new ManagedAssetImportValidationError(
      'Every selected asset must be an external asset in this workspace'
    );
  }

  const report: ManagedAssetImportReport = {
    assetIds,
    failures: [],
    processedAssetIds: [],
    total: assetIds.length,
  };
  const { data, error } = await admin
    .from('workspace_external_project_import_jobs')
    .insert({
      adapter: payload.adapter,
      canonical_external_project_id: payload.canonicalProjectId,
      report: report as unknown as NonNullable<Json>,
      requested_by: payload.actorId,
      source_reference: 'managed-assets',
      status: 'queued',
      ws_id: payload.workspaceId,
    })
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  return data;
}

async function importAsset(
  admin: AdminDb,
  workspaceId: string,
  adapter: string,
  assetId: string
) {
  const { data: asset, error } = await admin
    .from('workspace_external_project_assets')
    .select('*')
    .eq('ws_id', workspaceId)
    .eq('id', assetId)
    .single();
  if (error || !asset?.entry_id) {
    throw new Error(
      error?.message ?? 'External asset or owning entry is missing'
    );
  }
  if (!asset.source_url) {
    if (asset.storage_path) return;
    throw new Error('External asset has no importable source URL');
  }
  const { data: entry, error: entryError } = await admin
    .from('workspace_external_project_entries')
    .select('id, slug, collection_id')
    .eq('ws_id', workspaceId)
    .eq('id', asset.entry_id)
    .single();
  if (entryError) throw new Error(entryError.message);
  const { data: collection, error: collectionError } = await admin
    .from('workspace_external_project_collections')
    .select('slug')
    .eq('ws_id', workspaceId)
    .eq('id', entry.collection_id)
    .single();
  if (collectionError) throw new Error(collectionError.message);

  const sourceUrl = asset.source_url;
  const downloaded = await fetchManagedAsset(sourceUrl);
  const sanitized = sanitizeExternalProjectUpload(downloaded.buffer);
  if (!sanitized.ok) {
    throw new ManagedAssetImportValidationError(MALFORMED_IMAGE_MESSAGE);
  }
  const checksum = sanitized.contentSha256;
  const filename = sourceFilename(downloaded.finalUrl, downloaded.contentType);
  const path = [
    'external-projects',
    safePathSegment(adapter, 'external'),
    safePathSegment(collection.slug, 'collection'),
    safePathSegment(entry.slug, entry.id),
    // A fresh key per import: no import can overwrite an existing object,
    // including one an earlier import of the same bytes still references.
    `${generateRandomUUID()}-${filename}`,
  ].join('/');

  await uploadWorkspaceStorageFileDirect(workspaceId, path, sanitized.bytes, {
    contentType: downloaded.contentType,
    upsert: false,
  });
  const metadata =
    asset.metadata &&
    typeof asset.metadata === 'object' &&
    !Array.isArray(asset.metadata)
      ? { ...asset.metadata }
      : {};
  metadata.import = {
    checksumSha256: checksum,
    finalSourceUrl: downloaded.finalUrl.toString(),
    importedAt: new Date().toISOString(),
    sourceUrl,
  };
  // Conditional on the source URL read above: a concurrent import or a
  // deleted asset updates no row, and the new object is then unreferenced.
  const { data: updatedRows, error: updateError } = await admin
    .from('workspace_external_project_assets')
    .update({ metadata, source_url: null, storage_path: path })
    .eq('ws_id', workspaceId)
    .eq('id', assetId)
    .eq('source_url', sourceUrl)
    .select('id');
  if (updateError || !updatedRows?.length) {
    // Nothing references the new object, so it must not be left behind.
    await deleteWorkspaceStorageObjectByPath(workspaceId, path).catch(
      () => undefined
    );
    if (updateError) throw new Error(updateError.message);
  }
}

export async function processManagedAssetImportJob(
  workspaceId: string,
  jobId: string,
  db?: AdminDb
) {
  const admin = db ?? ((await createAdminClient()) as TypedSupabaseClient);
  const claimedAt = new Date();
  const staleBefore = new Date(claimedAt.getTime() - IMPORT_LEASE_MS);
  const { data: job, error } = await admin
    .from('workspace_external_project_import_jobs')
    .update({
      started_at: claimedAt.toISOString(),
      status: 'running',
    })
    .eq('ws_id', workspaceId)
    .eq('id', jobId)
    .eq('source_reference', 'managed-assets')
    .or(
      `status.in.(queued,failed),and(status.eq.running,started_at.lt.${staleBefore.toISOString()})`
    )
    .select('*')
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!job) {
    const current = await getManagedAssetImportJob(workspaceId, jobId, admin);
    if (!current) throw new Error('Managed asset import job not found');
    return current;
  }

  const report = parseReport(job.report);
  const processed = new Set(report.processedAssetIds);
  const pending = report.assetIds
    .filter((id) => !processed.has(id))
    .slice(0, IMPORT_BATCH_SIZE);
  const failures: ImportFailure[] = [];
  for (let index = 0; index < pending.length; index += IMPORT_CONCURRENCY) {
    await Promise.all(
      pending.slice(index, index + IMPORT_CONCURRENCY).map(async (assetId) => {
        try {
          await importAsset(admin, workspaceId, job.adapter, assetId);
          processed.add(assetId);
        } catch (importError) {
          failures.push({
            assetId,
            message: sanitizeManagedAssetImportFailureMessage(
              importError instanceof Error
                ? importError.message
                : String(importError)
            ),
          });
        }
      })
    );
  }

  const nextReport: ManagedAssetImportReport = {
    ...report,
    failures,
    processedAssetIds: [...processed],
  };
  const completed = processed.size === report.assetIds.length;
  const status = completed
    ? 'completed'
    : failures.length > 0
      ? 'failed'
      : 'queued';
  const { data: updated, error: updateError } = await admin
    .from('workspace_external_project_import_jobs')
    .update({
      completed_at: completed ? new Date().toISOString() : null,
      report: nextReport as unknown as NonNullable<Json>,
      status,
    })
    .eq('ws_id', workspaceId)
    .eq('id', job.id)
    .eq('status', 'running')
    .eq('started_at', claimedAt.toISOString())
    .select('*')
    .maybeSingle();
  if (updateError) throw new Error(updateError.message);
  if (!updated) {
    const current = await getManagedAssetImportJob(workspaceId, jobId, admin);
    if (!current) throw new Error('Managed asset import job not found');
    return current;
  }

  await invalidateWorkspaceExternalProjectCache(workspaceId, pending);
  return updated;
}

export async function getManagedAssetImportJob(
  workspaceId: string,
  jobId: string,
  db?: AdminDb
) {
  const admin = db ?? ((await createAdminClient()) as TypedSupabaseClient);
  const { data, error } = await admin
    .from('workspace_external_project_import_jobs')
    .select('*')
    .eq('ws_id', workspaceId)
    .eq('id', jobId)
    .eq('source_reference', 'managed-assets')
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}
