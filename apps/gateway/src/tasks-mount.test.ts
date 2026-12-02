import { afterEach, describe, expect, it, vi } from 'vitest';
import { manifest } from './manifest';
import {
  tasksAcceptCases,
  tasksDocumentHeaders,
} from './tasks-accept.test-fixtures';
import { withWebRest } from './web-rest.test-helper';
import { type CacheLike, createHandler, type Env } from './worker';

class MemoryCache implements CacheLike {
  entries = new Map<string, Response>();
  async match(request: Request) {
    return this.entries.get(request.url)?.clone();
  }
  async put(request: Request, response: Response) {
    this.entries.set(request.url, response);
  }
}

function handler() {
  const cache = new MemoryCache();
  return createHandler({ cache: () => cache, now: () => 0, manifest });
}

function tasksEnv(paths = '/tasks,/tasks/*') {
  const fetch = vi.fn(async (_request: Request) => new Response('tasks'));
  const env = {
    PUBLIC_HOST: 'tuturuuu.com',
    ...withWebRest(),
    GATEWAY_MOUNTED_PATHS: paths,
    MOUNT_TASKS: { fetch },
  } as unknown as Env;
  return { env, fetch };
}

function stubWeb() {
  const web = vi.fn(async () => new Response('web'));
  vi.stubGlobal('fetch', web);
  return web;
}

afterEach(() => vi.unstubAllGlobals());

describe('Tasks mount', () => {
  it.each([
    ['GET', 'en'],
    ['GET', 'vi'],
    ['HEAD', 'en'],
    ['HEAD', 'vi'],
  ])(
    'redirects a %s at /%s/tasks to the mounted locale',
    async (method, locale) => {
      const { env, fetch } = tasksEnv();
      const web = stubWeb();
      const query = '?ref=a%2Fb&ref=a+b';
      const headers =
        method === 'GET'
          ? tasksDocumentHeaders('text/html')
          : { accept: 'text/html' };
      const response = await handler()(
        new Request(`https://tuturuuu.com/${locale}/tasks${query}`, {
          method,
          headers,
        }),
        env
      );
      expect(response.status).toBe(307);
      expect(response.headers.get('location')).toBe(
        `https://tuturuuu.com/tasks/${locale}${query}`
      );
      expect(response.body).toBeNull();
      expect(fetch).not.toHaveBeenCalled();
      expect(web).not.toHaveBeenCalled();
    }
  );

  it('leaves POST to a Tasks locale alias with Web', async () => {
    const { env, fetch } = tasksEnv();
    const web = stubWeb();
    const response = await handler()(
      new Request('https://tuturuuu.com/vi/tasks?ref=a&ref=b', {
        method: 'POST',
        headers: { accept: 'text/html' },
        body: 'fixture',
      }),
      env
    );
    expect(response.headers.get('location')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    expect(web).toHaveBeenCalledOnce();
  });

  it.each(tasksAcceptCases)(
    'apex Tasks alias negotiates $name',
    async ({ accept, redirect }) => {
      const { env, fetch } = tasksEnv();
      const web = stubWeb();
      const query = '?ref=a%2fb&ref=a+b';
      const response = await handler()(
        new Request(`https://tuturuuu.com/vi/tasks${query}`, {
          headers: tasksDocumentHeaders(accept),
        }),
        env
      );

      expect(response.status).toBe(redirect ? 307 : 200);
      expect(response.headers.get('location')).toBe(
        redirect ? `https://tuturuuu.com/tasks/vi${query}` : null
      );
      expect(fetch).not.toHaveBeenCalled();
      expect(web).toHaveBeenCalledTimes(redirect ? 0 : 1);
    }
  );

  it.each([
    'application/json',
    'application/problem+json, */*',
    'text/event-stream',
    'text/html;q=0, */*',
    'text/html;q=0.4, application/json;q=0.9',
  ])(
    'keeps a document-marked alias with Web for Accept: %s',
    async (accept) => {
      const { env, fetch } = tasksEnv();
      const web = stubWeb();
      const response = await handler()(
        new Request('https://tuturuuu.com/vi/tasks', {
          headers: {
            accept,
            'sec-fetch-mode': 'navigate',
            'sec-fetch-dest': 'document',
          },
        }),
        env
      );
      expect(response.headers.get('location')).toBeNull();
      expect(fetch).not.toHaveBeenCalled();
      expect(web).toHaveBeenCalledOnce();
    }
  );

  it.each([
    { kind: 'no document signal', headers: new Headers() },
    {
      kind: 'navigation mode alone',
      headers: new Headers({ 'sec-fetch-mode': 'navigate' }),
    },
    {
      kind: 'disabled HTML Accept',
      headers: new Headers({ accept: 'text/html;q=0' }),
    },
    { kind: 'CORS', headers: new Headers({ 'sec-fetch-mode': 'cors' }) },
    {
      kind: 'JSON Accept',
      headers: new Headers({ accept: 'application/json' }),
    },
    {
      kind: 'problem JSON',
      headers: new Headers({ accept: 'application/problem+json' }),
    },
    {
      kind: 'event stream',
      headers: new Headers({ accept: 'text/event-stream' }),
    },
    {
      kind: 'WebSocket upgrade',
      headers: new Headers({ accept: 'text/html', upgrade: 'websocket' }),
    },
    {
      kind: 'same-origin fetch',
      headers: new Headers({
        'sec-fetch-mode': 'same-origin',
        'sec-fetch-dest': 'document',
      }),
    },
    {
      kind: 'iframe',
      headers: new Headers({
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'iframe',
      }),
    },
    {
      kind: 'empty destination',
      headers: new Headers({ 'sec-fetch-dest': 'empty' }),
    },
  ])(
    'leaves a non-document locale alias with Web ($kind)',
    async ({ headers }) => {
      const { env, fetch } = tasksEnv();
      const web = stubWeb();
      const response = await handler()(
        new Request('https://tuturuuu.com/vi/tasks', { headers }),
        env
      );
      expect(response.headers.get('location')).toBeNull();
      expect(fetch).not.toHaveBeenCalled();
      expect(web).toHaveBeenCalledOnce();
    }
  );

  it('keeps a locale alias with Web when the Tasks subtree is disabled', async () => {
    const { env, fetch } = tasksEnv('/tasks');
    const web = stubWeb();
    const response = await handler()(
      new Request('https://tuturuuu.com/en/tasks', {
        headers: { accept: 'text/html' },
      }),
      env
    );
    expect(response.headers.get('location')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    expect(web).toHaveBeenCalledOnce();
  });

  it.each([
    '/tasks',
    '/tasks/',
    '/tasks/vi',
    '/tasks/en/personal/boards/b1',
    '/tasks/personal/tasks/t1',
    '/tasks/verify-token',
    '/tasks/api/v1/workspaces/personal/tasks',
    '/tasks/_serverFn/abc',
    '/tasks/assets/app-abc.js',
    '/tasks/manifest.webmanifest',
  ])('dispatches %s to Tasks with its original URL', async (path) => {
    const { env, fetch } = tasksEnv();
    const web = stubWeb();
    const url = `https://tuturuuu.com${path}?ref=a&ref=b`;
    const response = await handler()(new Request(url), env);
    expect(response.headers.get('x-gateway-cache')).toBe('MOUNT');
    expect(fetch.mock.calls[0]?.[0].url).toBe(url);
    expect(web).not.toHaveBeenCalled();
  });

  it('forwards a mutation unchanged, minus client forwarding headers', async () => {
    const { env, fetch } = tasksEnv();
    stubWeb();
    const response = await handler()(
      new Request('https://tuturuuu.com/tasks/_serverFn/move-task', {
        method: 'POST',
        body: '{"taskId":"t1"}',
        headers: {
          'content-type': 'application/json',
          cookie: 'sb-access=1',
          origin: 'https://tuturuuu.com',
          'x-forwarded-host': 'evil.example',
          'x-tuturuuu-app-base': '/evil',
          'x-tuturuuu-account-action': '1',
        },
      }),
      env
    );
    expect(response.headers.get('x-gateway-cache')).toBe('MOUNT');
    const forwarded = fetch.mock.calls[0]?.[0] as Request;
    expect(forwarded.method).toBe('POST');
    expect(await forwarded.text()).toBe('{"taskId":"t1"}');
    expect(forwarded.headers.get('cookie')).toBe('sb-access=1');
    expect(forwarded.headers.get('origin')).toBe('https://tuturuuu.com');
    expect(forwarded.headers.get('x-forwarded-host')).toBeNull();
    expect(forwarded.headers.get('x-tuturuuu-app-base')).toBeNull();
    expect(forwarded.headers.get('x-tuturuuu-account-action')).toBe('1');
  });

  it.each([
    // Web's own workspace task pages and APIs are not the Tasks mount.
    '/personal/tasks',
    '/en/personal/tasks',
    '/api/v1/workspaces/personal/tasks',
    // Lookalikes.
    '/tasksx',
    '/tasks-board',
    '/tasks-team',
    '/en/tasks-board',
  ])('leaves %s with Web', async (path) => {
    const { env, fetch } = tasksEnv();
    const web = stubWeb();
    const response = await handler()(
      new Request(`https://tuturuuu.com${path}`),
      env
    );
    expect(response.headers.get('x-gateway-cache')).not.toBe('MOUNT');
    expect(fetch).not.toHaveBeenCalled();
    expect(web).toHaveBeenCalled();
  });

  it('serves nothing from Tasks on another host or without the binding', async () => {
    const { env, fetch } = tasksEnv();
    stubWeb();
    await handler()(new Request('https://tasks.tuturuuu.com/tasks'), env);
    const foreignAlias = await handler()(
      new Request('https://tasks.tuturuuu.com/vi/tasks', {
        headers: { accept: 'text/html' },
      }),
      env
    );
    expect(foreignAlias.headers.get('location')).toBeNull();
    const unbound = { ...env, MOUNT_TASKS: undefined } as unknown as Env;
    const response = await handler()(
      new Request('https://tuturuuu.com/tasks/personal'),
      unbound
    );
    expect(response.headers.get('x-gateway-cache')).not.toBe('MOUNT');
    expect(fetch).not.toHaveBeenCalled();
  });
});
