import { EventEmitter } from 'node:events';
import { get as httpGet } from 'node:http';
import { afterEach, expect, test } from 'bun:test';
import { announcedSize, download, fetchPublicDocument, packed, whole } from '../src/data/url-source';
import { LumenError } from '../src/errors';

const cleanup: (() => void)[] = [];
afterEach(() => { for (const close of cleanup.splice(0).reverse()) close(); });

const PAGE = 2 * 1024 * 1024, RULES = 256 * 1024;
type Pages = Record<string, () => Response | Promise<Response>>;
const words = (length: number) => () => new Response('x'.repeat(length), { headers: { 'content-type': 'text/plain' } });

/** Reads an address of an invented site the way Lumen does, with all but the way to its server. */
function site(port: number) {
  const get: typeof download = (url, limit, signal, large) =>
    download(new URL(`http://quay.example:${port}${url.pathname}`), limit, signal, large, async () => ({ address: '127.0.0.1', family: 4 }));
  return (path: string, signal?: AbortSignal) => fetchPublicDocument(`http://quay.example${path}`, signal, get);
}
function serve(pages: Pages) {
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => pages[new URL(request.url).pathname]?.() ?? new Response('', { status: 404 }) });
  cleanup.push(() => void server.stop(true));
  return site(server.port!);
}
async function goesOn(read: ReturnType<typeof site>) {
  await Bun.sleep(50);
  expect((await read('/short')).bytes.toString()).toBe('xxx');
}

for (const over of [1, 30_000, 3_000_000]) test(`a page that is ${over} too long is refused, and the next one is read`, async () => {
  const read = serve({ '/long': words(PAGE + over), '/whole': words(PAGE), '/short': words(3) });
  expect((await read('/whole')).bytes).toHaveLength(PAGE);
  await expect(read('/long')).rejects.toMatchObject({ code: 'data_url_large' });
  await goesOn(read);
});

test('the same after the site led to another address', async () => {
  const read = serve({ '/moved': () => new Response(null, { status: 302, headers: { location: 'http://quay.example/long' } }), '/long': words(PAGE + 1), '/short': words(3) });
  await expect(read('/moved')).rejects.toMatchObject({ code: 'data_url_large' });
  await goesOn(read);
});

test('rules of a site that are too long are refused, and another site is read', async () => {
  const read = serve({ '/robots.txt': words(RULES + 1), '/short': words(3) });
  await expect(read('/short')).rejects.toMatchObject({ code: 'data_url_failed' });
  await goesOn(serve({ '/short': words(3) }));
});

test('a page counts only when it ended whole, in whatever order its end and an error come', async () => {
  const begun = (told = 0) => {
    const from = new EventEmitter();
    const read = whole(from, { limit: 5, large: 'data_url_large', told }).then((bytes) => bytes.toString(), ({ code }: { code: string }) => code);
    from.emit('data', Buffer.from('quay'));
    return { from, read };
  };
  const long = begun();
  long.from.emit('data', Buffer.from('quay'));
  long.from.emit('end');
  long.from.emit('error', new Error('closed'));
  expect(await long.read).toBe('data_url_large');
  const fits = begun();
  fits.from.emit('data', Buffer.from('s'));
  fits.from.emit('end');
  fits.from.emit('error', new Error('closed'));
  expect(await fits.read).toBe('quays');
  const broken = begun();
  broken.from.emit('error', Object.assign(new Error('closed'), { code: 'closed' }));
  broken.from.emit('end');
  expect(await broken.read).toBe('closed');
  const part = begun(5);
  part.from.emit('end');
  expect(await part.read).toBe('data_url_failed');
});

test('a page that arrives in one piece and is too long is refused too', async () => {
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: words(100) });
  cleanup.push(() => void server.stop(true));
  const get = (limit: number) => download(new URL(`http://quay.example:${server.port}/`), limit, AbortSignal.timeout(5_000), 'data_url_large', async () => ({ address: '127.0.0.1', family: 4 }));
  await expect(get(99)).rejects.toMatchObject({ code: 'data_url_large' });
  await Bun.sleep(50);
  expect((await get(100)).bytes.toString()).toBe('x'.repeat(100));
});

test('a plain page is read with none or a character set in the encoding field', async () => {
  const plain = (encoding: string) => () => new Response('quay', { headers: { 'content-type': 'text/plain', 'content-encoding': encoding } });
  const read = serve({
    '/robots.txt': () => new Response('User-agent: *\nDisallow: /closed\n', { headers: { 'content-encoding': 'none' } }),
    '/none': plain('none'), '/charset': plain('utf-8'), '/closed': plain('none'),
  });
  for (const path of ['/none', '/charset']) {
    // A rejected read can lose the caller's frame. Assert the specific encoding failure here.
    const result = await read(path).then((page) => page.bytes.toString()).catch((error: unknown) => {
      if (error instanceof LumenError && error.code === 'data_url_rules_packed' && error.status === 415) return error.code;
      throw error;
    });
    expect(result).toBe('quay');
  }
  await expect(read('/closed')).rejects.toMatchObject({ code: 'data_url_robots' });
});

test('a list of encodings is checked one item at a time', () => {
  for (const value of ['gzip', 'x-gzip', 'deflate', 'compress', 'x-compress', 'br', 'zstd', 'dcb', 'dcz']) {
    expect(packed(new Headers({ 'content-encoding': 'Identity, ' + value.toUpperCase() + ', none' }))).toBe(true);
  }
  expect(packed(new Headers({ 'content-encoding': 'none, utf-8, identity' }))).toBe(false);
});

test('packed rules stop the request before the page and say why', async () => {
  let pages = 0;
  const read = serve({
    '/robots.txt': () => new Response(Bun.gzipSync('User-agent: *\nDisallow: /'), { headers: { 'content-encoding': 'gzip' } }),
    '/page': () => { pages++; return new Response('quay'); },
  });
  await expect(read('/page')).rejects.toMatchObject({ code: 'data_url_rules_packed', status: 415 });
  expect(pages).toBe(0);
});

test('a packed page gets its own message', async () => {
  const text = 'quay '.repeat(4_000), packed = Bun.gzipSync(text);
  const read = serve({ '/packed': () => new Response(packed, { headers: { 'content-type': 'text/plain', 'content-encoding': 'gzip' } }), '/short': words(3) });
  await expect(read('/packed')).rejects.toMatchObject({ code: 'data_url_packed' });
  await goesOn(read);
});

test('the announced size is checked before reading', async () => {
  const from = new EventEmitter();
  const read = whole(from, { limit: 4, large: 'data_url_large', told: 5 });
  expect(from.listenerCount('data')).toBe(0);
  from.emit('end');
  await expect(read).rejects.toMatchObject({ code: 'data_url_large' });
});

test('a partial response is distinguished from a whole page', async () => {
  const read = serve({
    '/part': () => new Response('one', { status: 206, headers: { 'content-range': 'bytes 0-2/6' } }),
    '/whole': () => new Response('one two', { headers: { 'content-encoding': 'Identity' } }),
  });
  await expect(read('/part')).rejects.toMatchObject({ code: 'data_url_failed' });
  expect((await read('/whole')).bytes.toString()).toBe('one two');
});

for (const [names, sent] of [
  ['its length', `Content-Length: 100000\r\n\r\n${'x'.repeat(1_000)}`],
  ['no length', `Transfer-Encoding: chunked\r\n\r\n3e8\r\n${'x'.repeat(1_000)}\r\n`],
  ['no length, inside a piece', `Transfer-Encoding: chunked\r\n\r\n3e8\r\n${'x'.repeat(400)}`],
]) test(`a page that names ${names} and breaks off in the middle is refused`, async () => {
  const server = Bun.listen({ port: 0, hostname: '127.0.0.1', socket: {
    data(socket, asked) {
      if (asked.toString().startsWith('GET /robots.txt')) socket.end('HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
      else socket.end(`HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nConnection: close\r\n${sent}`);
    },
  } });
  cleanup.push(() => server.stop(true));
  await expect(site(server.port)('/half')).rejects.toMatchObject({ code: 'data_url_failed' });
  await goesOn(serve({ '/short': words(3) }));
});

test('a transfer encoding takes precedence over an announced size', async () => {
  const headers = new Headers({ 'transfer-encoding': 'chunked', 'content-length': '3000000' });
  expect(announcedSize(headers)).toBe(0);
  headers.delete('transfer-encoding');
  expect(announcedSize(headers)).toBe(3000000);
  headers.set('content-length', '3e6');
  expect(announcedSize(headers)).toBe(0);

  const server = Bun.listen({ port: 0, hostname: '127.0.0.1', socket: {
    data(socket, asked) {
      if (asked.toString().startsWith('GET /robots.txt')) socket.end('HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
      else socket.end('HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nTransfer-Encoding: chunked\r\nContent-Length: 3000000\r\nConnection: close\r\n\r\n4\r\nquay\r\n0\r\n\r\n');
    },
  } });
  cleanup.push(() => server.stop(true));
  // A strict HTTP parser may reject both headers together before Lumen sees the response.
  const delivered = await new Promise<boolean>((resolve) => {
    const request = httpGet(`http://127.0.0.1:${server.port}/page`, { signal: AbortSignal.timeout(5000) }, (response) => {
      response.on('error', () => resolve(false));
      response.on('end', () => resolve(true));
      response.resume();
    });
    request.on('error', () => resolve(false));
  });
  const result = site(server.port)('/page', AbortSignal.timeout(5000));
  if (delivered) expect((await result).bytes.toString()).toBe('quay');
  else await expect(result).rejects.toMatchObject({ code: 'data_url_failed' });
});

test('a page that takes too long is refused', async () => {
  const slow = () => new Response(new ReadableStream({ start(stream) { stream.enqueue(new TextEncoder().encode('x'.repeat(1_000))); } }), { headers: { 'content-type': 'text/plain' } });
  const read = serve({ '/slow': slow, '/short': words(3) });
  await expect(read('/slow', AbortSignal.timeout(300))).rejects.toMatchObject({ code: 'data_url_failed' });
  await goesOn(read);
});
