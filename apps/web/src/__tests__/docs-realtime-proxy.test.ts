import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { signRealtimePayload } from '@tuturuuu/realtime/core/token';
import { NextRequest } from 'next/server';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('@/lib/api-cost-guard', () => ({
  guardApiCost: vi.fn().mockResolvedValue(null),
}));
vi.mock('@tuturuuu/auth/cli-session', () => ({
  verifyCliAccessToken: vi.fn().mockResolvedValue(null),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: vi.fn(),
  createAdminClient: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/proxy', () => ({
  getMalformedSupabaseAuthCookieNames: () => [],
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const secret = randomUUID();
function headers(
  operation: string,
  expiresIn = 15,
  aud = 'tuturuuu.docs.service',
  key = secret
) {
  const token = signRealtimePayload(
    {
      aud,
      operation,
      exp: Math.floor(Date.now() / 1000) + expiresIn,
      workspace: randomUUID(),
      document: randomUUID(),
      epoch: randomUUID(),
    },
    key
  );
  return { Authorization: `Bearer ${token}`, 'User-Agent': 'Docs Test' };
}

it.each(['publish', 'stop'])(
  'passes a signed %s callback through the real Web proxy',
  async (operation) => {
    vi.stubEnv('DOCS_REALTIME_SERVICE_SECRET', secret);
    const { proxy } = await import('../proxy');
    const response = await proxy(
      new NextRequest(
        `https://tuturuuu.com/api/v1/realtime/docs/${operation}`,
        {
          method: 'POST',
          headers: headers(operation),
        }
      )
    );
    expect(response.headers.get('x-middleware-next')).toBe('1');
  }
);

it('scopes callback trust to method, path, signature, operation, audience and lifetime', async () => {
  vi.stubEnv('DOCS_REALTIME_SERVICE_SECRET', secret);
  const { isTrustedProxyBypassForRequest } =
    await import('@tuturuuu/utils/api-proxy-guard');
  const publish = 'https://tuturuuu.com/api/v1/realtime/docs/publish';
  for (const [url, method, authorization] of [
    [publish, 'GET', headers('publish')],
    [publish + '/', 'POST', headers('publish')],
    [publish, 'POST', headers('stop')],
    [publish, 'POST', headers('publish', 90)],
    [publish, 'POST', headers('publish', -1)],
    [publish, 'POST', headers('publish', 15, 'tuturuuu.channels')],
    [
      publish,
      'POST',
      headers('publish', 15, 'tuturuuu.docs.service', randomUUID()),
    ],
  ] as const) {
    expect(
      isTrustedProxyBypassForRequest(
        new NextRequest(url, {
          method,
          headers: authorization,
        })
      )
    ).toBe(false);
  }
});

function forwardToFixture(pathname: string, init: RequestInit) {
  const request = { ...init, redirect: 'error' } as const;
  switch (pathname) {
    case '/api/v1/realtime/docs/publish':
      return fetch(
        'http://127.0.0.1:8795/api/v1/realtime/docs/publish',
        request
      );
    case '/api/v1/realtime/docs/stop':
      return fetch('http://127.0.0.1:8795/api/v1/realtime/docs/stop', request);
    default:
      return undefined;
  }
}

it('forwards only known callback paths to fixed fixture URLs and refuses redirects', async () => {
  const fetchFixture = vi
    .fn()
    .mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetchFixture);
  const init = { method: 'POST', body: 'fixture' };
  for (const operation of ['publish', 'stop']) {
    const path = `/api/v1/realtime/docs/${operation}`;
    await expect(forwardToFixture(path, init)).resolves.toHaveProperty(
      'status',
      204
    );
    expect(fetchFixture).toHaveBeenLastCalledWith(
      `http://127.0.0.1:8795${path}`,
      {
        ...init,
        redirect: 'error',
      }
    );
  }
  expect(
    forwardToFixture('/api/v1/realtime/docs/status', init)
  ).toBeUndefined();
  expect(fetchFixture).toHaveBeenCalledTimes(2);
});

it.skipIf(process.env.DOCS_REALTIME_PROXY_DRILL !== '1')(
  'runs Worker callbacks through Web proxy before the disposable SQL fixture',
  async () => {
    vi.stubEnv('DOCS_REALTIME_SERVICE_SECRET', secret);
    const { proxy } = await import('../proxy');
    let forwarded = 0;
    const server = createServer(async (incoming, outgoing) => {
      try {
        const url = new URL(incoming.url ?? '/', 'http://127.0.0.1:8798');
        const headers = new Headers(incoming.headers as Record<string, string>);
        const chunks = [];
        for await (const chunk of incoming) chunks.push(chunk);
        const body = Buffer.concat(chunks);
        const init = {
          method: incoming.method,
          headers,
          body: body.length ? body : undefined,
        };
        const admitted = await proxy(new NextRequest(url, init));
        if (admitted.headers.get('x-middleware-next') !== '1') {
          outgoing.writeHead(admitted.status).end();
          return;
        }
        const request = forwardToFixture(url.pathname, init);
        if (!request) {
          outgoing.writeHead(404).end();
          return;
        }
        forwarded++;
        const fixture = await request;
        outgoing.writeHead(fixture.status).end();
      } catch (error) {
        console.error(error);
        outgoing.writeHead(500).end();
      }
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(8798, '127.0.0.1', resolve);
    });
    try {
      const child = spawn('bun', ['scripts/drill.ts'], {
        cwd: fileURLToPath(new URL('../../../docs-realtime/', import.meta.url)),
        env: {
          ...process.env,
          DOCS_DRILL_PROXY_URL: 'http://127.0.0.1:8798',
          DOCS_DRILL_SERVICE_SECRET: secret,
        },
        stdio: 'inherit',
      });
      const code = await new Promise<number | null>((resolve, reject) => {
        child.on('error', reject);
        child.on('exit', resolve);
      });
      expect(code).toBe(0);
      expect(forwarded).toBeGreaterThanOrEqual(9);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  },
  240_000
);
