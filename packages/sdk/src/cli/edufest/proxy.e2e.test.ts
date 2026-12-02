import { execFile } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';

const run = promisify(execFile);

async function listen(server: Server) {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

function close(server: Server) {
  return new Promise<void>((resolve) => server.close(() => resolve()));
}

it('sends the bearer and PKCE exchange directly with ambient proxy variables set', async () => {
  let proxyRequests = 0;
  const proxy = createServer((_request, response) => {
    proxyRequests++;
    response.writeHead(502).end();
  });
  proxy.on('connect', (_request, socket) => {
    proxyRequests++;
    socket.destroy();
  });

  let sawBearer = false;
  let sawExchange = false;
  const admin = createServer(async (request, response) => {
    if (request.url === '/admin/api/cli/whoami') {
      sawBearer = request.headers.authorization === 'Bearer fixture-token';
      response.end(JSON.stringify({ role: 'organiser' }));
      return;
    }
    if (request.url === '/admin/api/cli/token') {
      let body = '';
      for await (const chunk of request) body += chunk;
      const input = JSON.parse(body) as Record<string, unknown>;
      sawExchange =
        input.code === 'fixture-grant' &&
        typeof input.code_verifier === 'string' &&
        input.code_verifier.length >= 43;
      response.end(
        JSON.stringify({
          token: 'x'.repeat(43),
          expiresAt: Date.now() + 60_000,
        })
      );
      return;
    }
    response.writeHead(404).end();
  });

  const [proxyOrigin, adminOrigin] = await Promise.all([
    listen(proxy),
    listen(admin),
  ]);
  try {
    await run(
      'bun',
      [
        '--no-env-file',
        '--eval',
        `
      const { EdufestClient } = await import(process.env.EDUFEST_CLIENT_FIXTURE);
      const { loginWithBrowser } = await import(process.env.EDUFEST_LOGIN_FIXTURE);
      const baseUrl = process.env.EDUFEST_ADMIN_FIXTURE;
      await new EdufestClient({ baseUrl, token: 'fixture-token' }).whoami();
      await loginWithBrowser({
        baseUrl,
        open(value) {
          const authorize = new URL(value);
          const callback = new URL(authorize.searchParams.get('redirect_uri'));
          callback.searchParams.set('code', 'fixture-grant');
          callback.searchParams.set('state', authorize.searchParams.get('state'));
          void fetch(callback, { proxy: false });
        },
        print() {},
      });
    `,
      ],
      {
        env: {
          ...process.env,
          HTTP_PROXY: proxyOrigin,
          http_proxy: proxyOrigin,
          HTTPS_PROXY: proxyOrigin,
          https_proxy: proxyOrigin,
          ALL_PROXY: proxyOrigin,
          all_proxy: proxyOrigin,
          NO_PROXY: '',
          no_proxy: '',
          EDUFEST_CLIENT_FIXTURE: resolve(__dirname, 'client.ts'),
          EDUFEST_LOGIN_FIXTURE: resolve(__dirname, 'login.ts'),
          EDUFEST_ADMIN_FIXTURE: adminOrigin,
        },
        timeout: 15_000,
      }
    );
    expect(sawBearer).toBe(true);
    expect(sawExchange).toBe(true);
    expect(proxyRequests).toBe(0);
  } finally {
    await Promise.all([close(admin), close(proxy)]);
  }
}, 25_000);
