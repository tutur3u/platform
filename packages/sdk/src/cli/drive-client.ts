import {
  encodePathSegment,
  getInternalApiClient,
  type InternalApiClientOptions,
} from '@tuturuuu/internal-api/client';
import {
  listWorkspaceStorageObjects,
  type WorkspaceStorageListResponse,
} from '@tuturuuu/internal-api/storage';
import { bindGlobalFetch } from '../fetch-receiver';
import type { TuturuuuUserClient } from '../platform';
import { shouldAttachSdkAuth } from '../platform-sdk-auth';

export type CliDriveOperation = 'upload' | 'list' | 'stat';

export interface CliDriveSessionResponse {
  expiresAt: string;
  expiresInSeconds: number;
  operations: CliDriveOperation[];
  scopes: string[];
  targetApp: string;
  token: string;
  tokenType: 'bearer';
  workspaceId: string;
}

export interface WorkspaceStorageStatObject {
  contentType: string | null;
  path: string;
  provider: 'r2' | 'supabase';
  size: number;
  updatedAt: string | null;
}

export interface WorkspaceStorageStatResponse {
  data: WorkspaceStorageStatObject;
}

export interface DriveFinalizeUploadResponse {
  autoExtract?: unknown;
  message?: string;
  object?: {
    path: string;
    provider: 'r2' | 'supabase';
    size: number;
  };
}

export function driveRequestError(stage: string, error: unknown) {
  // Upstream error payloads can contain signed URLs or bearer credentials.
  const status =
    error instanceof Error &&
    'status' in error &&
    typeof error.status === 'number'
      ? ` (HTTP ${error.status})`
      : '';
  return new Error(`${stage}${status}.`);
}

function createScopedDriveApiOptions(
  baseUrl: string,
  driveToken: string,
  fetchImpl: typeof fetch
): InternalApiClientOptions {
  return {
    baseUrl,
    defaultHeaders: {
      'X-SDK-Client': 'tuturuuu-cli',
    },
    fetch: async (input, init) => {
      const headers = new Headers(init?.headers);
      if (shouldAttachSdkAuth(input, baseUrl)) {
        headers.set('Authorization', `Bearer ${driveToken}`);
      } else {
        headers.delete('Authorization');
      }
      return fetchImpl(input, {
        ...init,
        headers,
        redirect: 'error',
      });
    },
  };
}

/**
 * Exchanges the operator's signed-in CLI session for a short-lived,
 * workspace-scoped, operation-scoped `drive`-target app session. The token
 * stays in memory inside the returned options closure and is never written to
 * disk or printed.
 */
export async function issueCliDriveSession(
  client: TuturuuuUserClient,
  workspaceId: string,
  operations: readonly CliDriveOperation[],
  fetchImpl = bindGlobalFetch()
): Promise<{
  driveApi: InternalApiClientOptions;
  workspaceId: string;
}> {
  const operatorApi = client.getClientOptions();
  const baseUrl = operatorApi.baseUrl;
  if (!baseUrl) {
    throw new Error('Missing platform base URL.');
  }

  const response = await getInternalApiClient(operatorApi)
    .json<CliDriveSessionResponse>(
      `/api/v1/workspaces/${encodePathSegment(workspaceId)}/storage/cli-session`,
      {
        body: JSON.stringify({ operations }),
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
      }
    )
    .catch((error) => {
      throw driveRequestError('Drive declined the CLI session', error);
    });

  if (
    typeof response.token !== 'string' ||
    !response.token.trim() ||
    response.targetApp !== 'drive' ||
    typeof response.workspaceId !== 'string' ||
    !response.workspaceId.trim()
  ) {
    throw new Error('Drive returned an invalid CLI session response.');
  }

  return {
    driveApi: createScopedDriveApiOptions(baseUrl, response.token, fetchImpl),
    workspaceId: response.workspaceId,
  };
}

export async function listDriveDirectory(
  driveApi: InternalApiClientOptions,
  workspaceId: string,
  query: {
    limit?: number;
    offset?: number;
    path?: string;
    search?: string;
    sortBy?: 'name' | 'created_at' | 'updated_at' | 'size';
    sortOrder?: 'asc' | 'desc';
  }
): Promise<
  WorkspaceStorageListResponse & {
    pagination: WorkspaceStorageListResponse['pagination'] & {
      hasMore?: boolean;
    };
  }
> {
  return listWorkspaceStorageObjects(workspaceId, query, driveApi).catch(
    (error) => {
      throw driveRequestError('Drive declined the directory listing', error);
    }
  );
}

export async function statDriveObject(
  driveApi: InternalApiClientOptions,
  workspaceId: string,
  path: string
): Promise<WorkspaceStorageStatObject> {
  const response = await getInternalApiClient(driveApi)
    .json<WorkspaceStorageStatResponse>(
      `/api/v1/workspaces/${encodePathSegment(workspaceId)}/storage/stat`,
      {
        cache: 'no-store',
        query: { path },
      }
    )
    .catch((error) => {
      throw driveRequestError('Drive declined the stat request', error);
    });

  if (!response.data || typeof response.data.path !== 'string') {
    throw new Error('Drive returned an invalid stat response.');
  }
  return response.data;
}

export async function finalizeDriveUpload(
  driveApi: InternalApiClientOptions,
  workspaceId: string,
  payload: {
    path: string;
    sha256: string;
    uploadId: string;
  }
): Promise<DriveFinalizeUploadResponse> {
  return getInternalApiClient(driveApi).json<DriveFinalizeUploadResponse>(
    `/api/v1/workspaces/${encodePathSegment(workspaceId)}/storage/finalize-upload`,
    {
      body: JSON.stringify(payload),
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
    }
  );
}
