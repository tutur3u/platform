import type { WorkspaceApiKey, WorkspaceApiKeyUsageLog } from '@tuturuuu/types';
import {
  encodePathSegment,
  getInternalApiClient,
  type InternalApiClientOptions,
} from './client';
import { parseInternalApiError } from './internal-api-error';

export interface WorkspaceApiKeyRole {
  id: string;
  name: string;
}

export interface ListWorkspaceApiKeysParams {
  page?: number | string;
  pageSize?: number | string;
  q?: string;
  workspaceId: string;
}

export interface ListWorkspaceApiKeysResponse {
  count: number;
  data: WorkspaceApiKey[];
}

export interface WorkspaceApiKeyResponse {
  data: WorkspaceApiKey;
}

export interface ListWorkspaceApiKeyRolesResponse {
  data: WorkspaceApiKeyRole[];
}

export interface WorkspaceApiKeyPayload {
  description?: string;
  expires_at: string | null;
  name: string;
  role_id: string | null;
}

export interface WorkspaceApiKeySecretResponse {
  key: string;
  message: string;
  prefix: string;
}

export interface WorkspaceApiKeyMutationResponse {
  message: string;
}

const REMOVAL_PENDING_MESSAGE =
  'API key revoked. Removal is still pending; retry the delete.';

/** A 202 confirms revocation while the record still awaits removal. */
export type WorkspaceApiKeyDeleteResponse =
  | { message: 'success'; deleted?: never; revoked?: never }
  | {
      message: typeof REMOVAL_PENDING_MESSAGE;
      deleted: false;
      revoked: true;
    };

export interface WorkspaceApiKeyUsageLogsParams {
  endpoint?: string;
  from?: string;
  keyId: string;
  method?: string;
  page?: number | string;
  pageSize?: number | string;
  status?: string;
  to?: string;
  workspaceId: string;
}

export interface WorkspaceApiKeyUsageLogStats {
  avgResponseTime: number;
  successRate: number;
  totalRequests: number;
}

export interface ListWorkspaceApiKeyUsageLogsResponse {
  count: number;
  data: WorkspaceApiKeyUsageLog[];
  stats: WorkspaceApiKeyUsageLogStats;
}

function workspaceApiKeysPath(workspaceId: string) {
  return `/api/v1/workspaces/${encodePathSegment(workspaceId)}/api-keys`;
}

function workspaceApiKeyPath(workspaceId: string, keyId: string) {
  return `${workspaceApiKeysPath(workspaceId)}/${encodePathSegment(keyId)}`;
}

export async function listWorkspaceApiKeys(
  { page = 1, pageSize = 10, q, workspaceId }: ListWorkspaceApiKeysParams,
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(options);

  return client.json<ListWorkspaceApiKeysResponse>(
    workspaceApiKeysPath(workspaceId),
    {
      cache: 'no-store',
      query: {
        page,
        pageSize,
        q: q || undefined,
      },
    }
  );
}

export async function getWorkspaceApiKey(
  workspaceId: string,
  keyId: string,
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(options);

  return client.json<WorkspaceApiKeyResponse>(
    workspaceApiKeyPath(workspaceId, keyId),
    {
      cache: 'no-store',
    }
  );
}

export async function listWorkspaceApiKeyRoles(
  workspaceId: string,
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(options);

  return client.json<ListWorkspaceApiKeyRolesResponse>(
    `${workspaceApiKeysPath(workspaceId)}/roles`,
    {
      cache: 'no-store',
    }
  );
}

export async function createWorkspaceApiKey(
  workspaceId: string,
  payload: WorkspaceApiKeyPayload,
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(options);

  return client.json<WorkspaceApiKeySecretResponse>(
    workspaceApiKeysPath(workspaceId),
    {
      body: JSON.stringify(payload),
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      method: 'POST',
    }
  );
}

export async function updateWorkspaceApiKey(
  workspaceId: string,
  keyId: string,
  payload: Partial<WorkspaceApiKeyPayload>,
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(options);

  return client.json<WorkspaceApiKeyMutationResponse>(
    workspaceApiKeyPath(workspaceId, keyId),
    {
      body: JSON.stringify(payload),
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      method: 'PUT',
    }
  );
}

export async function deleteWorkspaceApiKey(
  workspaceId: string,
  keyId: string,
  options?: InternalApiClientOptions
): Promise<WorkspaceApiKeyDeleteResponse> {
  const client = getInternalApiClient(options);
  const response = await client.fetch(workspaceApiKeyPath(workspaceId, keyId), {
    cache: 'no-store',
    method: 'DELETE',
  });
  if (!response.ok) throw await parseInternalApiError(response);

  const body: unknown = await response.json().catch(() => null);
  if (body && typeof body === 'object' && 'message' in body) {
    const fields = Object.keys(body).length;
    if (response.status === 200 && fields === 1 && body.message === 'success') {
      return { message: body.message };
    }
    if (
      response.status === 202 &&
      fields === 3 &&
      body.message === REMOVAL_PENDING_MESSAGE &&
      'revoked' in body &&
      body.revoked === true &&
      'deleted' in body &&
      body.deleted === false
    ) {
      return {
        message: body.message,
        revoked: body.revoked,
        deleted: body.deleted,
      };
    }
  }

  throw new Error('Unexpected workspace API key delete response');
}

export async function rotateWorkspaceApiKey(
  workspaceId: string,
  keyId: string,
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(options);

  return client.json<WorkspaceApiKeySecretResponse>(
    `${workspaceApiKeyPath(workspaceId, keyId)}/rotate`,
    {
      cache: 'no-store',
      method: 'POST',
    }
  );
}

export async function listWorkspaceApiKeyUsageLogs(
  {
    endpoint,
    from,
    keyId,
    method,
    page = 1,
    pageSize = 10,
    status,
    to,
    workspaceId,
  }: WorkspaceApiKeyUsageLogsParams,
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(options);

  return client.json<ListWorkspaceApiKeyUsageLogsResponse>(
    `${workspaceApiKeyPath(workspaceId, keyId)}/usage-logs`,
    {
      cache: 'no-store',
      query: {
        endpoint: endpoint || undefined,
        from: from || undefined,
        method: method || undefined,
        page,
        pageSize,
        status: status || undefined,
        to: to || undefined,
      },
    }
  );
}
