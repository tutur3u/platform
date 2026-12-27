// @vitest-environment jsdom
import { registerDefaultAppBaseResolver } from '@tuturuuu/internal-api/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { reorderTask } from '../task/reorder';

const WS_ID = '00000000-0000-0000-0000-000000000000';
const TASK_ID = '72f1343b-29fd-482d-a416-7b018bf01465';
const TASK_PATH = `/api/v1/workspaces/${WS_ID}/tasks/${TASK_ID}`;

function stubTaskUpdateFetch() {
  const fetchMock = vi.fn(
    async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(
        JSON.stringify({
          task: { id: TASK_ID, list_id: 'in-progress', sort_key: 2000 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function requestedUrl(fetchMock: ReturnType<typeof stubTaskUpdateFetch>) {
  const [input] = fetchMock.mock.calls[0] ?? [];
  return new URL(String(input), 'https://tuturuuu.com');
}

describe('reorderTask API base', () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
    vi.unstubAllGlobals();
  });

  it('sends the list move to the Tasks mount on tuturuuu.com/tasks', async () => {
    vi.stubGlobal('window', { location: { origin: 'https://tuturuuu.com' } });
    cleanups.push(
      registerDefaultAppBaseResolver((path) => `/tasks${path}`, {
        app: 'tasks',
      })
    );
    const fetchMock = stubTaskUpdateFetch();

    await reorderTask(WS_ID, TASK_ID, 'in-progress', 2000);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe('PUT');
    expect(requestedUrl(fetchMock).pathname).toBe(`/tasks${TASK_PATH}`);
  });

  it('keeps the current origin when no Tasks app base is registered', async () => {
    vi.stubGlobal('window', { location: { origin: 'https://tuturuuu.com' } });
    const fetchMock = stubTaskUpdateFetch();

    await reorderTask(WS_ID, TASK_ID, 'in-progress', 2000);

    expect(requestedUrl(fetchMock).toString()).toBe(
      `https://tuturuuu.com${TASK_PATH}`
    );
  });
});
