import { mountedFetch } from '@/lib/mounted-api';

export interface WorkspaceUserOptionData {
  id: string;
  full_name?: string | null;
  display_name?: string | null;
  email?: string | null;
}

export const USERS_INFINITE_PAGE_SIZE = 50;

export async function fetchWorkspaceUsersPage(
  wsId: string,
  {
    page = 1,
    query = '',
  }: {
    page?: number;
    query?: string;
  } = {}
) {
  const from = (page - 1) * USERS_INFINITE_PAGE_SIZE;
  const to = from + USERS_INFINITE_PAGE_SIZE - 1;
  const searchParams = new URLSearchParams({
    from: String(from),
    to: String(to),
    limit: String(USERS_INFINITE_PAGE_SIZE),
  });

  if (query.trim()) {
    searchParams.set('q', query.trim());
  }

  const response = await mountedFetch(
    `/api/v1/workspaces/${wsId}/users?${searchParams.toString()}`,
    {
      cache: 'no-store',
    }
  );

  if (!response.ok) {
    throw new Error('Failed to fetch users');
  }

  const payload = (await response.json()) as {
    data?: WorkspaceUserOptionData[];
    count?: number;
  };

  return {
    data: payload.data ?? [],
    count: payload.count ?? 0,
    page,
  };
}

export async function fetchWorkspaceUserById(wsId: string, userId: string) {
  const response = await mountedFetch(
    `/api/v1/workspaces/${wsId}/users/${userId}`,
    {
      cache: 'no-store',
    }
  );

  if (!response.ok) {
    throw new Error('Failed to fetch user');
  }

  return (await response.json()) as WorkspaceUserOptionData;
}
