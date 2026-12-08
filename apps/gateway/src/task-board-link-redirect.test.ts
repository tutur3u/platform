import { afterEach, describe, expect, it, vi } from 'vitest';
import { manifest } from './manifest';
import { tasksDocumentHeaders } from './tasks-accept.test-fixtures';
import { withWebRest } from './web-rest.test-helper';
import { createHandler, type Env } from './worker';

const WS = '86f5dd41-0000-4000-8000-000000000000';
const BOARD = 'fcdee18e-0000-4000-8000-000000000001';
const QUERY = '?task=d8b2adc7-0000-4000-8000-000000000002';

async function send(
  path: string,
  {
    host = 'tuturuuu.com',
    mounts = '/tasks,/tasks/*',
    headers = tasksDocumentHeaders('text/html'),
    method = 'GET',
  } = {}
) {
  const fetch = vi.fn(async () => new Response('tasks'));
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('web'))
  );
  const env = {
    PUBLIC_HOST: 'tuturuuu.com',
    ...withWebRest(),
    GATEWAY_MOUNTED_PATHS: mounts,
    MOUNT_TASKS: { fetch },
  } as unknown as Env;
  const handle = createHandler({
    cache: () => ({ match: async () => undefined, put: async () => {} }),
    now: () => 0,
    manifest,
  });
  const response = await handle(
    new Request(`https://${host}${path}`, { method, headers }),
    env
  );
  return { response, fetch };
}

afterEach(() => vi.unstubAllGlobals());

describe('task board links without the Tasks mount prefix', () => {
  it.each([
    [`/${WS}/boards/${BOARD}${QUERY}`, `/tasks/${WS}/boards/${BOARD}${QUERY}`],
    [
      `/vi/${WS}/boards/${BOARD}${QUERY}`,
      `/tasks/vi/${WS}/boards/${BOARD}${QUERY}`,
    ],
    [`/${WS}/boards`, `/tasks/${WS}/boards`],
    [`/en/${WS}/boards/${BOARD}`, `/tasks/en/${WS}/boards/${BOARD}`],
    [
      `/personal/boards/${BOARD}${QUERY}`,
      `/tasks/personal/boards/${BOARD}${QUERY}`,
    ],
    [
      `/internal/boards/${BOARD}${QUERY}`,
      `/tasks/internal/boards/${BOARD}${QUERY}`,
    ],
  ])('redirects %s under the mount', async (path, target) => {
    const { response, fetch } = await send(path);
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      `https://tuturuuu.com${target}`
    );
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    `/${WS}`,
    `/${WS}/boardsx`,
    `/${WS}/whiteboards/${BOARD}`,
    `/${WS}/mind/boards/${BOARD}`,
    `/${WS}/tasks/boards/${BOARD}`,
    `/foo/boards/${BOARD}`,
    `/Personal/boards/${BOARD}`,
    `/personalx/boards/${BOARD}`,
    `/api/v1/workspaces/${WS}/boards`,
    `/tasks/${WS}/boards/${BOARD}`,
  ])('leaves %s alone', async (path) => {
    const { response, fetch } = await send(path);
    expect(response.status).not.toBe(307);
    expect(response.headers.get('location')).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(path.startsWith('/tasks/') ? 1 : 0);
  });

  it.each([
    { method: 'POST' },
    { headers: new Headers({ accept: '*/*', 'sec-fetch-mode': 'cors' }) },
    { host: 'tasks.tuturuuu.com' },
    { mounts: '' },
    { mounts: '/tasks' },
  ])('does not redirect outside an apex navigation: %o', async (options) => {
    const { response } = await send(`/${WS}/boards/${BOARD}${QUERY}`, options);
    expect(response.headers.get('location')).toBeNull();
  });
});
