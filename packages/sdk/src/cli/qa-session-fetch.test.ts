import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, type RequestListener } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { QaUsersAdminClient } from '../platform-qa-users';
import { getClient, runAccountGroup } from './account-group';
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

  it('uses the QA transport when the account group mints a session', async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'ttr-qa-wire-'));
    vi.stubEnv('TUTURUUU_QA_HOME', join(scratch, 'qa'));
    const out = join(scratch, 'state.json');
    const expiresAt = '2030-01-01T00:00:00.000Z';
    const runId = 'abcd1234';
    const user = { userId: USER_ID, email: `qa+${runId}-1@tuturuuu.com` };
    const requests: { path: string | undefined; browserHeaders: string[] }[] =
      [];
    try {
      await withServer(
        (req, res) => {
          req.resume();
          res.setHeader('Content-Type', 'application/json');
          if (
            req.method === 'POST' &&
            req.url === '/api/v1/admin/qa/test-users'
          ) {
            res.writeHead(201);
            res.end(
              JSON.stringify({
                runId,
                expiresAt,
                purpose: 'fleet-tuturuuu',
                runWorkspaceId: USER_ID,
                failed: [],
                users: [
                  {
                    ...user,
                    ordinal: 1,
                    tier: 'FREE',
                    staff: false,
                    password: 'loopback-fixture-password',
                  },
                ],
              })
            );
            return;
          }
          const browserHeaders = Object.keys(req.headers).filter(
            (header) => header === 'origin' || header.startsWith('sec-fetch-')
          );
          requests.push({ path: req.url, browserHeaders });
          if (
            req.method !== 'POST' ||
            req.url !== SESSION_PATH ||
            browserHeaders.length
          ) {
            res.writeHead(403);
            res.end(JSON.stringify({ message: 'Unexpected session request' }));
            return;
          }
          res.end(
            JSON.stringify({
              ...user,
              runId,
              expiresAt,
              origin: 'https://tuturuuu.com',
              cookies: [{ name: 'fixture-session', value: 'fixture-cookie' }],
              session: { expiresAt: 1_800_000_000 },
            })
          );
        },
        async (baseUrl) => {
          const command = runAccountGroup('qa', {
            action: 'session',
            config: {
              baseUrl,
              session: {
                accessToken: 'fixture-token',
                refreshToken: 'fixture-refresh',
              },
            },
            flags: { role: 'member', out },
            json: true,
            positionals: ['qa', 'session'],
          }).finally(() => {
            expect(requests).toEqual([
              { path: SESSION_PATH, browserHeaders: [] },
            ]);
          });
          await expect(command).resolves.toBe(true);
          expect(JSON.parse(await readFile(out, 'utf8'))).toMatchObject({
            cookies: [{ name: 'fixture-session', domain: 'tuturuuu.com' }],
          });
        }
      );
    } finally {
      vi.unstubAllEnvs();
      await rm(scratch, { recursive: true, force: true });
    }
  });

  it('propagates caller cancellation after the request reaches the server', async () => {
    const caller = new AbortController();
    const reason = new Error('Caller cancelled QA session');
    const deadline = new AbortController();
    const timeout = vi
      .spyOn(AbortSignal, 'timeout')
      .mockReturnValue(deadline.signal);
    try {
      await withServer(
        (_req, res) => {
          caller.abort(reason);
          // Give a request that ignores cancellation a deterministic response.
          setImmediate(() => res.end());
        },
        async (baseUrl) => {
          await expect(
            fetchQaSession(baseUrl + SESSION_PATH, {
              ...POST_JSON,
              signal: caller.signal,
            })
          ).rejects.toMatchObject({
            name: 'AbortError',
            cause: reason,
          });
        }
      );
    } finally {
      timeout.mockRestore();
    }
  });

  it('requires HTTPS for non-local session requests', async () => {
    await expect(
      fetchQaSession('http://non-local.invalid' + SESSION_PATH, {
        ...POST_JSON,
        // Even if the protocol guard regresses, the request cannot leave the process.
        signal: AbortSignal.abort(),
      })
    ).rejects.toThrow('require HTTPS except on localhost');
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
