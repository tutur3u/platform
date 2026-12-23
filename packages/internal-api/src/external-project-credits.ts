import {
  encodePathSegment,
  getInternalApiClient,
  type InternalApiClientOptions,
} from './client';

/** Publish or withdraw the credits of the workspace's linked site. */
export async function setWorkspacePublicCredits(
  workspaceId: string,
  payload: { enabled: boolean; expectedProject: string },
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(options);
  await client.json<void>(
    `/api/v1/workspaces/${encodePathSegment(workspaceId)}/external-projects/credits-policy`,
    {
      body: JSON.stringify(payload),
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      method: 'PUT',
    }
  );
}
