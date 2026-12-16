import { afterEach, describe, expect, it, vi } from 'vitest';
import { manifest } from './manifest';
import { withWebRest } from './web-rest.test-helper';
import { readStorableBody, VERIFY_BODY_MAX_BYTES } from './cache-rules';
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

const ENV: Env = {
  PUBLIC_HOST: 'tuturuuu.com',
  MARKETING_ORIGIN: 'https://marketing-origin.example',
  GATEWAY_MARKETING_GROUPS: 'legal,company,products,solutions,blog,home',
  ...withWebRest(),
};

function setup(origin: (request: Request) => Response) {
  const cache = new MemoryCache();
  let now = 1_000_000;
  const fetchMock = vi.fn(async (input: Request) => origin(input));
  vi.stubGlobal('fetch', fetchMock);
  const handle = createHandler({
    cache: () => cache,
    now: () => now,
    manifest,
  });
  return {
    cache,
    fetchMock,
    advance: (seconds: number) => {
      now += seconds * 1000;
    },
    call: (
      path: string,
      init?: RequestInit,
      ctx?: { waitUntil(promise: Promise<unknown>): void }
    ) => handle(new Request(`https://tuturuuu.com${path}`, init), ENV, ctx),
  };
}

const html = (body: BodyInit | null, headers: Record<string, string> = {}) =>
  new Response(body, {
    headers: { 'content-type': 'text/html; charset=utf-8', ...headers },
  });
/** A 200 page streamed with no declared length and no bytes. */
const emptyStream = () =>
  html(new ReadableStream({ start: (controller) => controller.close() }));
/** A 200 page whose stream fails after its first bytes. */
const cutStream = () => {
  let sent = false;
  return html(
    new ReadableStream({
      pull(controller) {
        if (sent) controller.error(new Error('origin aborted'));
        else controller.enqueue(new TextEncoder().encode('<html><body>'));
        sent = true;
      },
    })
  );
};
/** A 200 page whose stream fails before any bytes. */
const failedStream = () =>
  html(
    new ReadableStream({
      pull(controller) {
        controller.error(new Error('origin aborted'));
      },
    })
  );
const complete = () => html('<html>home</html>');

afterEach(() => vi.unstubAllGlobals());

describe('page body integrity', () => {
  it.each(['/', '/about'])(
    'answers a streamed empty 200 for %s with BYPASS and no-store, and never stores it',
    async (path) => {
      const t = setup(emptyStream);
      const response = await t.call(path);
      expect(response.status).toBe(200);
      expect(response.headers.get('x-gateway-cache')).toBe('BYPASS');
      expect(response.headers.get('x-gateway-bypass')).toBe('empty-body');
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(t.cache.entries.size).toBe(0);
    }
  );

  it('never stores a page whose declared length is zero or not met', async () => {
    for (const [body, length, reason] of [
      ['', '0', 'empty-body'],
      ['<html>', '2048', 'truncated-body'],
    ]) {
      const t = setup(() => html(body, { 'content-length': length }));
      const response = await t.call('/');
      expect(response.headers.get('x-gateway-bypass')).toBe(reason);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(t.cache.entries.size).toBe(0);
    }
  });

  it('never stores a page whose stream fails before its end', async () => {
    const t = setup(cutStream);
    const response = await t.call('/');
    await response.text().catch(() => '');
    expect(t.cache.entries.size).toBe(0);
    const next = await t.call('/');
    expect(next.headers.get('x-gateway-cache')).not.toBe('HIT');
  });

  it('answers 502 with no-store when the page stream fails before any bytes', async () => {
    const t = setup(failedStream);
    const response = await t.call('/');
    expect(response.status).toBe(502);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(t.cache.entries.size).toBe(0);
  });

  it('stores a complete page and serves it with its body', async () => {
    const t = setup(complete);
    expect((await t.call('/')).headers.get('x-gateway-cache')).toBe('MISS');
    const hit = await t.call('/');
    expect(hit.headers.get('x-gateway-cache')).toBe('HIT');
    expect(await hit.text()).toBe('<html>home</html>');
  });

  it.each([
    ['a streamed empty 200', emptyStream],
    ['a stream that fails', cutStream],
    ['a stream that fails before any bytes', failedStream],
    ['a zero declared length', () => html('', { 'content-length': '0' })],
    [
      'fewer bytes than declared',
      () => html('<html>', { 'content-length': '2048' }),
    ],
  ])('keeps the stale page when the refresh answers %s', async (_, broken) => {
    let origin = complete;
    const t = setup(() => origin());
    await t.call('/');
    origin = broken;
    t.advance(400);
    const stale = await t.call('/');
    expect(stale.headers.get('x-gateway-cache')).toBe('STALE');
    expect(await stale.text()).toBe('<html>home</html>');
    expect(t.fetchMock).toHaveBeenCalledTimes(2);
    const after = await t.call('/');
    expect(after.headers.get('x-gateway-cache')).toBe('STALE');
    expect(await after.text()).toBe('<html>home</html>');
  });
});

describe('only GET writes the cache', () => {
  it('a HEAD on a stale page serves it without refreshing', async () => {
    const t = setup(complete);
    await t.call('/');
    t.advance(400);
    const head = await t.call('/', { method: 'HEAD' });
    expect(head.headers.get('x-gateway-cache')).toBe('STALE');
    expect(await head.text()).toBe('');
    expect(t.fetchMock).toHaveBeenCalledTimes(1);
    // The next GET refreshes it from a GET origin request.
    await t.call('/');
    expect(t.fetchMock).toHaveBeenCalledTimes(2);
    expect(t.fetchMock.mock.calls[1]?.[0].method).toBe('GET');
  });

  it('a HEAD miss is never stored', async () => {
    const t = setup(complete);
    const head = await t.call('/', { method: 'HEAD' });
    expect(head.headers.get('x-gateway-cache')).toBe('MISS');
    expect(t.cache.entries.size).toBe(0);
  });

  it('a refreshed page keeps its full body', async () => {
    let body = '<html>v1</html>';
    const t = setup(() => html(body));
    await t.call('/');
    body = '<html>v2</html>';
    t.advance(400);
    await t.call('/');
    const fresh = await t.call('/');
    expect(fresh.headers.get('x-gateway-cache')).toBe('HIT');
    expect(await fresh.text()).toBe('<html>v2</html>');
  });
});

describe('stored copies describe their own bytes', () => {
  // Workers decode a fetched body as JS reads it, while the origin's wire
  // headers stay. The mock returns decoded bytes with those headers.
  const encoded = (encoding = 'gzip') =>
    html('<html>home</html>', {
      'content-encoding': encoding,
      'content-length': '7',
    });

  it.each(['gzip', 'br'])(
    'stores a decoded %s page without its wire encoding headers',
    async (encoding) => {
      const t = setup(() => encoded(encoding));
      const miss = await t.call('/');
      expect(miss.headers.get('x-gateway-cache')).toBe('MISS');
      expect(miss.headers.get('content-encoding')).toBeNull();
      expect(await miss.text()).toBe('<html>home</html>');
      const stored = [...t.cache.entries.values()][0];
      expect(stored?.headers.get('content-encoding')).toBeNull();
      expect(stored?.headers.get('content-length')).toBe('17');
      const hit = await t.call('/');
      expect(hit.headers.get('content-encoding')).toBeNull();
      expect(await hit.text()).toBe('<html>home</html>');
    }
  );

  it('refreshes a decoded page without its wire encoding headers', async () => {
    let origin = complete;
    const t = setup(() => origin());
    await t.call('/');
    origin = () => encoded('br');
    t.advance(400);
    await t.call('/');
    const stored = [...t.cache.entries.values()][0];
    expect(stored?.headers.get('content-encoding')).toBeNull();
    expect(stored?.headers.get('content-length')).toBe('17');
    expect(await (await t.call('/')).text()).toBe('<html>home</html>');
  });

  it('treats a stream of only empty chunks as an empty body', async () => {
    const t = setup(() =>
      html(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(0));
            controller.enqueue(new Uint8Array(0));
            controller.close();
          },
        })
      )
    );
    const response = await t.call('/');
    expect(response.headers.get('x-gateway-bypass')).toBe('empty-body');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(t.cache.entries.size).toBe(0);
  });

  it('never stores an identity body with a malformed length', async () => {
    for (const length of ['-1', '0x11', '17.0']) {
      const t = setup(() =>
        html('<html>home</html>', { 'content-length': length })
      );
      const response = await t.call('/');
      expect(await response.text()).toBe('<html>home</html>');
      expect(t.cache.entries.size).toBe(0);
    }
  });

  it('delivers a body over the store cap in full and never stores it', async () => {
    const size = VERIFY_BODY_MAX_BYTES + 1024;
    for (const headers of [{ 'content-length': String(size) }, {}] as Record<
      string,
      string
    >[]) {
      const t = setup(() => html(new Uint8Array(size).fill(97), headers));
      const response = await t.call('/');
      expect((await response.arrayBuffer()).byteLength).toBe(size);
      expect(t.cache.entries.size).toBe(0);
    }
  });

  it('stores through waitUntil while the client streams its branch', async () => {
    const t = setup(() => html(new Blob(['<html>home</html>']).stream()));
    const pending: Promise<unknown>[] = [];
    const response = await t.call('/', undefined, {
      waitUntil: (promise) => pending.push(promise),
    });
    expect(await response.text()).toBe('<html>home</html>');
    await Promise.all(pending);
    expect(t.cache.entries.size).toBe(1);
    const hit = await t.call('/');
    expect(await hit.text()).toBe('<html>home</html>');
  });

  it('answers a HEAD hit without a body', async () => {
    const t = setup(complete);
    await t.call('/');
    const head = await t.call('/', { method: 'HEAD' });
    expect(head.headers.get('x-gateway-cache')).toBe('HIT');
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');
  });
});

describe('readStorableBody', () => {
  it('refuses an identity body declared over the cap without reading it', async () => {
    const pull = vi.fn();
    const response = new Response(new ReadableStream({ pull }), {
      headers: { 'content-length': String(VERIFY_BODY_MAX_BYTES + 1) },
    });
    expect(await readStorableBody(response)).toBeNull();
    expect(pull).not.toHaveBeenCalled();
  });

  it.each(['-1', '0x11', '17.0', '1e1', ''])(
    'refuses an identity body whose length %j is not a decimal integer',
    async (length) => {
      const response = new Response('<html>home</html>', {
        headers: { 'content-length': length },
      });
      expect(await readStorableBody(response)).toBeNull();
    }
  );

  it('reads an identity body whose decimal length matches', async () => {
    const response = new Response('<html>home</html>', {
      headers: { 'content-length': '17' },
    });
    expect((await readStorableBody(response))?.byteLength).toBe(17);
  });
});
