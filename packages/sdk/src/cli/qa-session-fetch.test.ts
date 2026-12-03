import { once } from 'node:events';
import { createServer, type RequestListener } from 'node:http';
import { describe, expect, it, vi } from 'vitest';
import { QaUsersAdminClient } from '../platform-qa-users';
import { getClient } from './account-group';
import { fetchQaSession } from './qa-session-fetch';

const USER_ID = 'ba785429-df37-413d-bbcb-cfc892c1d0f8';
const SESSION_PATH = `/api/v1/admin/qa/test-users/${USER_ID}/session`;
const POST_JSON = { method: 'POST', body: '{}' };

async function withServer(
  handler: RequestListener,
  run: (baseUrl: string) => Promise<void>
) {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('Missing server port');
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    server.closeAllConnections();
    server.close();
    await once(server, 'close');
  }
}

describe('QA session transport', () => {
  it('sends the session origin in JSON and omits browser headers on the wire', async () => {
    const origin = 'https://meet.tuturuuu.com';
    await withServer(
      async (req, res) => {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const browserHeaders = [
          'origin',
          'sec-fetch-mode',
          'sec-fetch-site',
          'sec-fetch-dest',
        ].filter((header) => header in req.headers);
        res.writeHead(browserHeaders.length ? 403 : 201, {
          'Content-Type': 'application/json',
        });
        res.end(
          JSON.stringify({
            userId: USER_ID,
            browserHeaders,
            path: req.url,
            body: JSON.parse(Buffer.concat(chunks).toString()),
          })
        );
      },
      async (baseUrl) => {
        const client = getClient(
          {
            baseUrl,
            session: {
              accessToken: 'loopback-test-session',
              refreshToken: 'loopback-test-refresh',
            },
          },
          fetchQaSession
        );
        await expect(
          client.qa.users.session(USER_ID, { origin })
        ).resolves.toMatchObject({
          userId: USER_ID,
          browserHeaders: [],
          path: `/api/v1/admin/qa/test-users/${USER_ID}/session`,
          body: { origin },
        });
      }
    );
  });

  it('rejects a redirect without making a second request', async () => {
    const paths: (string | undefined)[] = [];
    await withServer(
      (req, res) => {
        paths.push(req.url);
        res.writeHead(req.url === '/other' ? 204 : 307, { Location: '/other' });
        res.end();
      },
      async (baseUrl) => {
        const client = new QaUsersAdminClient({
          baseUrl,
          fetch: fetchQaSession,
        });
        await expect(client.session(USER_ID)).rejects.toThrow(
          'cannot follow redirects'
        );
      }
    );
    expect(paths).toEqual([`/api/v1/admin/qa/test-users/${USER_ID}/session`]);
  });
  it('aborts a server that never sends a response', async () => {
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    const shortDeadline = vi
      .spyOn(AbortSignal, 'timeout')
      .mockImplementation(() => timeout(100));
    let received = false;
    try {
      await withServer(
        () => {
          received = true;
        },
        async (baseUrl) => {
          await expect(
            fetchQaSession(baseUrl + SESSION_PATH, POST_JSON)
          ).rejects.toMatchObject({
            name: 'AbortError',
          });
        }
      );
      expect(received).toBe(true);
      expect(shortDeadline).toHaveBeenCalledWith(30_000);
    } finally {
      shortDeadline.mockRestore();
    }
  });

  it.each(['declared', 'streamed'])(
    'rejects a %s body above 1 MiB',
    async (mode) => {
      const oversized = Buffer.alloc(1024 * 1024 + 1);
      await withServer(
        (_, res) => {
          if (mode === 'declared') {
            res.writeHead(201, { 'Content-Length': oversized.length });
            res.flushHeaders();
            return;
          }
          res.writeHead(201, { 'Transfer-Encoding': 'chunked' });
          res.write(oversized);
        },
        async (baseUrl) => {
          await expect(
            fetchQaSession(baseUrl + SESSION_PATH, POST_JSON)
          ).rejects.toThrow('exceeds 1 MiB');
        }
      );
    }
  );

  it.each(['URL', 'Request'])(
    'uses the native path for %s input',
    async (kind) => {
      await withServer(
        (req, res) => {
          res.writeHead(req.headers['sec-fetch-mode'] ? 403 : 201);
          res.end();
        },
        async (baseUrl) => {
          const url = new URL(SESSION_PATH, baseUrl);
          const response =
            kind === 'URL'
              ? await fetchQaSession(url, POST_JSON)
              : await fetchQaSession(new Request(url, POST_JSON));
          expect(response.status).toBe(201);
        }
      );
    }
  );
});
