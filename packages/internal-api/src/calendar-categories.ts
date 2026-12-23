import type { InternalApiClientOptions } from './client';
import { encodePathSegment, getInternalApiClient } from './client';

export interface CalendarCategory {
  id: string;
  ws_id?: string;
  name: string;
  color: string | null;
  position: number | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface CalendarCategoryPayload {
  name: string;
  color?: string | null;
}

export interface CalendarCategoriesResponse {
  categories: CalendarCategory[];
}

export interface CalendarCategoriesReorderPayload {
  categories: Array<{
    id: string;
    position: number;
  }>;
}

export async function listWorkspaceCalendarCategories(
  wsId: string,
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(options);
  return client.json<CalendarCategoriesResponse>(
    `/api/v1/workspaces/${encodePathSegment(wsId)}/calendar/categories`,
    {
      cache: 'no-store',
    }
  );
}

export async function createWorkspaceCalendarCategory(
  wsId: string,
  payload: CalendarCategoryPayload,
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(options);
  return client.json<{ category: CalendarCategory }>(
    `/api/v1/workspaces/${encodePathSegment(wsId)}/calendar/categories`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    }
  );
}

export async function updateWorkspaceCalendarCategory(
  wsId: string,
  categoryId: string,
  payload: CalendarCategoryPayload,
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(options);
  return client.json<{ category: CalendarCategory }>(
    `/api/v1/workspaces/${encodePathSegment(wsId)}/calendar/categories/${encodePathSegment(
      categoryId
    )}`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    }
  );
}

export async function deleteWorkspaceCalendarCategory(
  wsId: string,
  categoryId: string,
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(options);
  return client.json<{ message: string }>(
    `/api/v1/workspaces/${encodePathSegment(wsId)}/calendar/categories/${encodePathSegment(
      categoryId
    )}`,
    {
      method: 'DELETE',
      cache: 'no-store',
    }
  );
}

export async function reorderWorkspaceCalendarCategories(
  wsId: string,
  payload: CalendarCategoriesReorderPayload,
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(options);
  return client.json<CalendarCategoriesResponse>(
    `/api/v1/workspaces/${encodePathSegment(wsId)}/calendar/categories/reorder`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    }
  );
}
