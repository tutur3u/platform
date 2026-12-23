import { resolveInternalApiUrl } from '@tuturuuu/internal-api/client';

/**
 * Address of a certificates API call for this workspace. Members use Finance at
 * tuturuuu.com/finance, where a plain `/api/...` call reaches Web, which has
 * none of these routes, so every call in this folder starts here.
 */
export function instrumentsUrl(wsId: string, path: string): string {
  return resolveInternalApiUrl(
    `/api/v1/workspaces/${wsId}/finance/instruments/${path}`
  );
}
