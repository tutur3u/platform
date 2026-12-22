import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, HEAD } from './route';

const sql = vi.hoisted(() => Object.assign(vi.fn(), { end: vi.fn() }));
const connect = vi.hoisted(() => vi.fn());
const worker = vi.hoisted(() => ({
  env: {} as { CREDITS_HYPERDRIVE?: { connectionString?: string } },
  waitUntil: vi.fn(),
  context: vi.fn(),
}));
const limit = vi.hoisted(() => vi.fn());
vi.mock('@/lib/rate-limit', () => ({ checkRateLimitRedis: limit }));
vi.mock('postgres', () => ({ default: connect }));
vi.mock('@opennextjs/cloudflare/cloudflare-context', () => ({
  getCloudflareContext: worker.context,
}));
vi.mock('next/server', () => ({ connection: async () => undefined }));

// The shape a Hyperdrive binding hands a Worker: an address inside Cloudflare.
const HYPERDRIVE =
  'postgresql://user:local@example.hyperdrive.local:5432/db?sslmode=disable';
const ws = '123e4567-e89b-12d3-a456-426614174000';
const other = '223e4567-e89b-12d3-a456-426614174000';
const row = {
  workspace: ws,
  writer: true,
  project: 'registered-test-app',
  present: true,
  valid: true,
  lines: '["One","Two"]',
};
const absent = { ...row, present: false, valid: null, lines: null };

async function read(method: 'GET' | 'HEAD', tag = '', wsId = ws, query = '') {
  const request = new Request(`https://example.org/${wsId}/credits${query}`, {
    method,
    headers: {
      'If-None-Match': tag,
      Authorization: 'Bearer ignored-test-marker',
    },
  });
  const response = await (method === 'GET' ? GET : HEAD)(request, {
    params: Promise.resolve({ wsId }),
  });
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('cdn-cache-control')).toBe('no-store');
  expect(response.headers.get('vercel-cdn-cache-control')).toBe('no-store');
  if (method === 'HEAD' || response.status !== 200)
    expect(response.body).toBeNull();
  if (response.status >= 400) expect(response.headers.has('etag')).toBe(false);
  return response;
}

beforeEach(() => {
  worker.env = { CREDITS_HYPERDRIVE: { connectionString: HYPERDRIVE } };
  worker.waitUntil.mockReset();
  worker.context
    .mockReset()
    .mockImplementation(() => ({ env: worker.env, ctx: worker }));
  connect.mockReset().mockReturnValue(sql);
  sql.end.mockReset().mockResolvedValue(undefined);
  vi.stubEnv('TRUSTED_PROXY', 'none');
  limit.mockReset().mockResolvedValue({ allowed: true });
  sql.mockReset().mockResolvedValue([row]);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe('published credits', () => {
  it('shares one anonymous limit across methods, workspaces and validators', async () => {
    limit.mockResolvedValue({ allowed: false, reset: 1 });
    for (const [handler, id, method] of [
      [GET, ws, 'GET'],
      [HEAD, other, 'HEAD'],
    ] as const) {
      const request = new Request('https://example.org/credits', {
        method,
        headers: { 'x-forwarded-for': id === ws ? '192.0.2.1' : '192.0.2.2' },
      });
      const response = await handler(request, {
        params: Promise.resolve({ wsId: id }),
      });
      expect(response.status).toBe(429);
      expect(response.headers.get('Retry-After')).toBe('1');
      expect(response.body).toBeNull();
    }
    expect((await read('GET', '*')).status).toBe(429);
    expect((await read('HEAD', '*')).status).toBe(429);
    expect(limit).toHaveBeenCalledTimes(4);
    expect(new Set(limit.mock.calls.map(([key]) => key)).size).toBe(1);
    expect(limit).toHaveBeenCalledWith(
      expect.stringMatching(/^delivery:credits:ip:[a-f0-9]{64}$/),
      { maxRequests: 120, windowMs: 60_000 },
      { failClosed: true }
    );
    expect(sql).not.toHaveBeenCalled();
  });

  it('partitions trusted addresses and groups Worker requests', async () => {
    vi.stubEnv('TRUSTED_PROXY', 'cloudflare');
    for (const worker of [false, true]) {
      for (const ip of ['192.0.2.1', '192.0.2.2']) {
        const headers = new Headers({ 'cf-connecting-ip': ip });
        if (worker) headers.set('cf-worker', 'example.org');
        await GET(new Request('https://example.org/credits', { headers }), {
          params: Promise.resolve({ wsId: ws }),
        });
      }
    }
    const keys = limit.mock.calls
      .map(([key]) => key)
      .filter((k) => k.includes(':ip:'));
    expect(keys).toHaveLength(4);
    expect(keys[0]).not.toBe(keys[1]);
    expect(keys[2]).toBe(keys[3]);
    expect(keys[0]).not.toBe(keys[2]);
  });

  it('never queries SQL if the rate store fails', async () => {
    limit.mockResolvedValueOnce({ unavailable: true, allowed: true });
    limit.mockRejectedValueOnce(new Error('unavailable'));
    expect((await read('GET', '*')).status).toBe(503);
    expect((await read('HEAD')).status).toBe(503);
    expect(sql).not.toHaveBeenCalled();
  });

  it('fails closed without the binding and never falls back to a URL', async () => {
    const url = 'postgresql://reader@pooler.example.org:5432/db';
    vi.stubEnv('CREDITS_READ_DATABASE_URL', url);
    vi.stubEnv('PLATFORM_DATABASE_URL', url);
    vi.stubEnv('DATABASE_URL', url);
    for (const env of [
      {},
      { CREDITS_HYPERDRIVE: {} },
      { CREDITS_HYPERDRIVE: { connectionString: '' } },
      { CREDITS_HYPERDRIVE: { connectionString: 'not a url' } },
      { CREDITS_HYPERDRIVE: { connectionString: 'https://example.org/db' } },
    ]) {
      worker.env = env;
      expect((await read('GET', '*')).status).toBe(503);
      expect((await read('HEAD', '*')).status).toBe(503);
    }
    worker.context.mockImplementation(() => {
      throw new Error('not a Worker');
    });
    expect((await read('GET')).status).toBe(503);
    expect(connect).not.toHaveBeenCalled();
    expect(sql).not.toHaveBeenCalled();
  });

  it('opens one Hyperdrive client per request and closes it either way', async () => {
    expect((await read('GET')).status).toBe(200);
    sql.mockRejectedValueOnce(new Error('private'));
    expect((await read('GET')).status).toBe(503);
    expect(connect).toHaveBeenCalledTimes(2);
    expect(sql.end).toHaveBeenCalledTimes(2);
    expect(worker.waitUntil).toHaveBeenCalledTimes(2);
    for (const [url, options] of connect.mock.calls) {
      expect(url).toBe(HYPERDRIVE);
      expect(options).toMatchObject({ max: 1, connect_timeout: 3 });
      // TLS to the database belongs to Hyperdrive; nothing here may relax it.
      expect(options).not.toHaveProperty('ssl');
    }
  });

  it('holds no TLS override and no environment credential', () => {
    const source = readFileSync(
      new URL('./route.ts', import.meta.url).pathname,
      'utf8'
    );
    expect(source).not.toMatch(
      /rejectUnauthorized|\bssl\b\s*:|sslmode\s*=|process\.env|NODE_TLS/u
    );
  });

  it('binds only the normalized workspace without a caller-selected project in one statement', async () => {
    const response = await read('GET', '', ws.toUpperCase());
    expect(await response.json()).toEqual({ credits: ['One', 'Two'] });
    expect(sql).toHaveBeenCalledTimes(1);
    const [pieces, ...args] = sql.mock.calls[0]!;
    expect(args).toEqual([ws]);
    const statement = pieces.join('?').replace(/\s+/g, ' ');
    for (const fragment of [
      'pg_catalog.pg_is_in_recovery()',
      'now() as read_at',
      "current_setting('transaction_read_only')",
      'p.id = b.canonical_project_id',
      'b.ws_id = ?::uuid and b.is_enabled',
      "b.public_credits_enabled and p.adapter = 'custom' and p.is_active",
      'c.ws_id = a.ws_id',
      "c.slug = 'side-banners' and c.is_enabled",
      'e.ws_id = a.ws_id',
      'e.collection_id = c.id',
      "e.slug = '_site-settings' and e.status = 'published'",
    ])
      expect(statement).toContain(fragment);
  });

  it('distinguishes defaults, explicit hide and exact limits', async () => {
    const limit = Array(20).fill('😀'.repeat(80));
    for (const credits of [null, [], limit]) {
      sql.mockResolvedValueOnce([{ ...row, lines: JSON.stringify(credits) }]);
      expect(await (await read('GET')).json()).toEqual({ credits });
    }
    sql.mockResolvedValueOnce([{ ...row, lines: null }]);
    expect(await (await read('GET')).json()).toEqual({ credits: null });
  });

  it('rechecks after edit, draft transition and binding loss', async () => {
    const tag = (await read('GET')).headers.get('etag')!;
    expect((await read('GET', tag)).status).toBe(304);
    sql.mockResolvedValueOnce([{ ...row, lines: '["Edited"]' }]);
    const edited = await read('GET', tag);
    expect(await edited.json()).toEqual({ credits: ['Edited'] });
    expect(edited.headers.get('etag')).not.toBe(tag);
    sql.mockResolvedValueOnce([absent]);
    expect(
      await (await read('GET', edited.headers.get('etag')!)).json()
    ).toEqual({ credits: null });
    sql.mockResolvedValueOnce([{ ...absent, workspace: null, project: null }]);
    expect((await read('GET', tag)).status).toBe(404);
    expect(sql).toHaveBeenCalledTimes(5);
  });

  it('scopes validators by workspace and returns matching HEAD headers', async () => {
    const response = await read('GET');
    const tag = response.headers.get('etag')!;
    const head = await read('HEAD');
    expect(head.status).toBe(200);
    expect(head.headers.get('etag')).toBe(tag);
    expect(head.headers.get('content-type')).toBe('application/json');
    expect((await read('HEAD', tag)).status).toBe(304);
    sql.mockResolvedValueOnce([{ ...row, workspace: other }]);
    const second = await read('GET', tag, other);
    expect(second.status).toBe(200);
    expect(second.headers.get('etag')).not.toBe(tag);
  });

  for (const method of ['GET', 'HEAD'] as const) {
    it(`${method} rejects selectors and invalid IDs before SQL`, async () => {
      for (const id of [
        'invalid',
        `${ws}0`,
        ws.replaceAll('-', ''),
        'g' + ws.slice(1),
      ])
        expect((await read(method, '*', id)).status).toBe(400);
      expect((await read(method, '*', ws, '?preview=true')).status).toBe(400);
      expect(sql).not.toHaveBeenCalled();
    });

    it(`${method} rejects disabled/inactive, foreign and ambiguous results before 304`, async () => {
      for (const denied of [
        { ...absent, workspace: null, project: null },
        { ...row, workspace: other },
        { ...row, project: null },
      ]) {
        sql.mockResolvedValueOnce([denied]);
        expect((await read(method, '*')).status).toBe(404);
      }
      for (const bad of [
        [],
        [row, row],
        [{ ...row, writer: false }],
        [{ ...row, valid: false }],
      ]) {
        sql.mockResolvedValueOnce(bad);
        expect((await read(method, '*')).status).toBe(503);
      }
      sql.mockRejectedValueOnce(new Error('private'));
      expect((await read(method, '*')).status).toBe(503);
    });

    it(`${method} fails closed on malformed text even with a wildcard`, async () => {
      for (const value of [
        {},
        42,
        [null],
        [''],
        [' trailing '],
        ['a\nb'],
        ['<b>'],
        ['\u0085'],
        ['x\u0000'],
        ['a\u2028b'],
        ['\ud800'],
        ['\udfff'],
        ['a\u2029b'],
        ['😀'.repeat(81)],
        ['a'.repeat(161)],
        Array(21).fill('x'),
      ]) {
        sql.mockResolvedValueOnce([{ ...row, lines: JSON.stringify(value) }]);
        expect((await read(method, '*')).status).toBe(503);
      }
    });
  }
});

it('charges IP first then a normalized workspace even for HEAD and stops on denial', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  try {
    limit
      .mockResolvedValueOnce({ allowed: true })
      .mockResolvedValueOnce({ allowed: false, reset: 1 });
    expect((await read('HEAD', '*', ws.toUpperCase())).status).toBe(429);
    expect(limit.mock.calls[0]?.[0]).toMatch(/^delivery:credits:ip:/);
    expect(limit).toHaveBeenNthCalledWith(
      2,
      'delivery:credits:ws:' + createHash('sha256').update(ws).digest('hex'),
      { maxRequests: 120, windowMs: 60_000 },
      { failClosed: true }
    );
    expect(warn).toHaveBeenCalledWith('credits_workspace_429');
    limit
      .mockResolvedValueOnce({ allowed: true })
      .mockResolvedValueOnce({ unavailable: true });
    expect((await read('GET')).status).toBe(503);
    expect(sql).not.toHaveBeenCalled();
  } finally {
    warn.mockRestore();
  }
});

it('never reuses an ETag across projects in one workspace', async () => {
  const tag = (await read('GET')).headers.get('etag')!;
  sql.mockResolvedValueOnce([{ ...row, project: 'new-project' }]);
  const response = await read('HEAD', tag);
  expect(response.status).toBe(200);
  expect(response.headers.get('etag')).not.toBe(tag);
});
