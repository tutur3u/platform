import { expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp, VERSION } from '../src/app';
import type { Fetch } from '../src/net/pinned-fetch';
import { Downloads, PackFiles } from '../src/samples/downloads';
import type { SampleContents, SampleList, SampleLoaded } from '../src/samples/types';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';
import { carries, GARDEN, samplePackOf } from './sample-pack';

const { pack: described, data } = samplePackOf();
const garden = { ...described, version: '4' };
const orchard = { ...garden, sha256: 'a'.repeat(64), id: 'orchard', name: { en: 'Orchard', vi: 'Vườn cây' }, version: '4.1' };
const ADDRESS = `https://tuturuuu.com/lumen/packs/garden/4/${garden.sha256}.zip`;
const body = (bytes: Buffer) => new Uint8Array(bytes);

/** Answers the way the archive does: whole files, and the rest of one. */
const archive: (request: Request) => Response = (request) => {
  const from = Number(/^bytes=(\d+)-$/.exec(request.headers.get('range') ?? '')?.[1] ?? 0);
  return new Response(body(data.subarray(from)), { status: from ? 206 : 200, headers: { 'content-length': String(data.length - from), ...(from && { 'content-range': `bytes ${from}-${data.length - 1}/${data.length}` }) } });
};
/** Half of it, and then the connection is gone or says nothing more. */
const half = (end: 'closed' | 'broken' | 'silent') => () => {
  let sent = false;
  // The end comes once the first half was taken, however busy the computer is.
  return new Response(new ReadableStream({ pull(stream) {
    if (!sent) { sent = true; stream.enqueue(body(data.subarray(0, 300))); }
    else if (end === 'closed') stream.close(); else if (end === 'broken') stream.error(new Error('gone'));
  } }, { highWaterMark: 0 }));
};

function lumen(answer: (request: Request) => Response | Promise<Response>, packs: unknown[] = [garden]) {
  const temporary = temporaryHome();
  const asked: { request: Request; init?: RequestInit }[] = [];
  const state = { answer };
  const fetch: Fetch = async (input, init) => {
    const request = new Request(input, init);
    asked.push({ request, init });
    return state.answer(request);
  };
  const app = openApp(temporary.home, { keychain: memoryKeychain(), logsPath: ':memory:', fetch, samples: carries(packs.map((pack) => ({ pack }))) });
  const request = <T = unknown>(path: string, method = 'GET', sent?: object) => dispatch(app.routes, new Request(`http://localhost/api/samples${path}`, { method, ...(sent && { body: JSON.stringify(sent) }), headers: { 'content-type': 'application/json' } })) as Promise<T>;
  const list = async () => (await request<SampleList>('')).packs;
  const until = async (fine: (packs: SampleList['packs']) => boolean) => { for (let i = 0; i < 2000; i++) { const now = await list(); if (fine(now)) return now; await Bun.sleep(5); } throw new Error(JSON.stringify(await list())); };
  return { home: temporary.home, folder: join(temporary.home, 'sample-packs'), asked, state, request, list, until, close: () => { app.close(); temporary.cleanup(); } };
}

test('one press downloads a pack, opens it, and nothing is asked again', async () => {
  const s = lumen(archive);
  try {
    expect(await s.list()).toMatchObject([{ id: 'garden', here: false }]);
    // Looking at the list and asking for a file start no download.
    await expect(s.request('/garden/files')).rejects.toThrow('sample_away');
    await expect(s.request('/garden/file?path=README.txt')).rejects.toThrow('sample_away');
    expect(s.asked).toHaveLength(0);

    const { project } = await s.request<SampleLoaded>('/garden/load', 'POST', { locale: 'en' });
    expect(project).toBeTruthy();
    expect(s.asked.map(({ request: { url, method } }) => [method, url])).toEqual([['GET', ADDRESS]]);
    const { request: { headers }, init } = s.asked[0]!;
    expect(Object.fromEntries(headers)).toEqual({ 'user-agent': `Lumen/${VERSION}`, accept: 'application/zip', 'accept-encoding': 'identity' });
    expect(init).toMatchObject({ credentials: 'omit', redirect: 'manual' });

    s.state.answer = () => { throw new Error('offline'); };
    expect((await s.request<SampleContents>('/garden/files')).files.map(({ path }) => path).sort()).toEqual(Object.keys(GARDEN).sort());
    expect((await s.request<{ text: string }>('/garden/text?path=README.txt')).text).toContain('made up');
    expect(await s.request<SampleLoaded>('/garden/load', 'POST', { locale: 'en' })).toEqual({ project });
    expect(s.asked).toHaveLength(1);
    expect(readdirSync(s.folder)).toEqual([`${garden.sha256}.zip`]);

    // Removing the download leaves the project alone.
    expect(await s.list()).toMatchObject([{ here: true, downloaded: true, project }]);
    await s.request('/garden/download', 'DELETE');
    expect(readdirSync(s.folder)).toEqual([]);
    expect(await s.list()).toMatchObject([{ here: false, project }]);
  } finally { s.close(); }
});

test('what came stays, and the next try asks only for the rest', async () => {
  for (const end of ['closed', 'broken'] as const) {
    const s = lumen(half(end));
    try {
      await expect(s.request('/garden/load', 'POST', { locale: 'en' })).rejects.toThrow('sample_download_offline');
      expect(await s.list()).toMatchObject([{ here: false, download: { state: 'failed', error: 'sample_download_offline', done: 300 } }]);
      s.state.answer = archive;
      await s.request('/download', 'POST', { id: 'garden' });
      await s.until(([pack]) => pack!.here);
      expect(s.asked[1]!.request.headers.get('range')).toBe('bytes=300-');
      expect(readFileSync(join(s.folder, `${garden.sha256}.zip`)).equals(data)).toBe(true);
    } finally { s.close(); }
  }
  // A server that sends everything again is taken from the beginning.
  const s = lumen(half('closed'));
  try {
    await expect(s.request('/garden/load', 'POST', { locale: 'en' })).rejects.toThrow('sample_download_offline');
    s.state.answer = () => new Response(body(data));
    await s.request('/garden/load', 'POST', { locale: 'en' });
    expect(readFileSync(join(s.folder, `${garden.sha256}.zip`)).equals(data)).toBe(true);
  } finally { s.close(); }
});

test('anything but exactly the files that were described is refused, and nothing of it stays', async () => {
  const wrong = Buffer.from(data);
  wrong[40]! ^= 1;
  const away = ['sample_download_away', false] as const, damaged = ['sample_download_damaged', false] as const;
  const answers: [() => Response, readonly [string, boolean]][] = [
    [() => new Response(null, { status: 302, headers: { location: 'https://elsewhere.example/x.zip' } }), away],
    [() => new Response(null, { status: 404 }), away],
    [() => new Response('busy', { status: 503 }), away],
    [() => new Response(body(data), { status: 206, headers: { 'content-range': `bytes 0-${data.length - 1}/${data.length}` } }), away],
    [() => new Response(body(wrong)), damaged],
    [() => new Response(body(Buffer.concat([data, Buffer.from('x')]))), damaged],
    [() => new Response(body(data), { headers: { 'content-length': '7' } }), damaged],
  ];
  for (const [answer, [told]] of answers) {
    const s = lumen(answer);
    try {
      await expect(s.request('/garden/load', 'POST', { locale: 'en' })).rejects.toThrow(told);
      expect(readdirSync(s.folder)).toEqual([]);
      expect(s.asked).toHaveLength(1);
      expect(await s.list()).toMatchObject([{ here: false, download: { state: 'failed', error: told } }]);
      expect((await s.list())[0]!.project).toBeUndefined();
    } finally { s.close(); }
  }
  // The rest of another file.
  const s = lumen(half('closed'));
  try {
    await expect(s.request('/garden/load', 'POST', { locale: 'en' })).rejects.toThrow('sample_download_offline');
    s.state.answer = () => new Response(body(data.subarray(300)), { status: 206, headers: { 'content-range': `bytes 300-${data.length}/${data.length + 1}` } });
    await expect(s.request('/garden/load', 'POST', { locale: 'en' })).rejects.toThrow('sample_download_damaged');
    expect(readdirSync(s.folder)).toEqual([]);
  } finally { s.close(); }
});

test('a download can be stopped, continued and thrown away', async () => {
  const s = lumen(half('silent'), [garden, orchard]);
  try {
    await s.request('/download', 'POST');
    // The list knows at once, or a page would not ask again.
    expect((await s.list()).map(({ download }) => download?.state)).toEqual(['loading', 'waiting']);
    await s.until(([one, two]) => one!.download?.done === 300 && two!.download?.state === 'waiting');
    // One at a time.
    expect(s.asked).toHaveLength(1);
    await s.request('/garden/stop', 'POST');
    await s.until(([one, two]) => one!.download?.state === 'stopped' && two!.download?.done === 300);
    await s.request('/orchard/stop', 'POST');
    await s.until(([, two]) => two!.download?.state === 'stopped');
    s.state.answer = archive;
    await s.request('/download', 'POST', { id: 'garden' });
    await s.until(([one]) => one!.here);
    expect(s.asked.at(-1)!.request.headers.get('range')).toBe('bytes=300-');
    await s.request('/orchard/download', 'DELETE');
    expect((await s.list())[1]).toMatchObject({ here: false });
    expect((await s.list())[1]!.download).toBeUndefined();
    expect(readdirSync(s.folder)).toEqual([`${garden.sha256}.zip`]);
  } finally { s.close(); }
});

test('a server that says nothing is given up', async () => {
  const temporary = temporaryHome();
  try {
    const files = new PackFiles(join(temporary.home, 'packs'));
    const downloads = new Downloads(files, { version: '1', silence: 40, fetch: async (_, init) => {
      const answer = half('silent')();
      return new Response(new ReadableStream({ async start(stream) {
        init!.signal!.addEventListener('abort', () => stream.error(init!.signal!.reason));
        stream.enqueue((await answer.body!.getReader().read()).value!);
      } }));
    } });
    await expect(downloads.need(garden)).rejects.toThrow('sample_download_offline');
    expect(await downloads.state(garden)).toEqual({ state: 'failed', done: 300, error: 'sample_download_offline' });
  } finally { temporary.cleanup(); }
});

test('files that were changed on the disk are not opened, and can be downloaded again', async () => {
  const s = lumen(archive);
  try {
    await s.request('/garden/load', 'POST', { locale: 'en' });
    const path = join(s.folder, `${garden.sha256}.zip`);
    const other = Buffer.from(data);
    other[40]! ^= 1;
    writeFileSync(path, other);
    await expect(s.request('/garden/files')).rejects.toThrow('sample_away');
    expect(existsSync(path)).toBe(false);
    await s.request('/download', 'POST', { id: 'garden' });
    await s.until(([pack]) => pack!.here);
  } finally { s.close(); }
});

test('only packs with a sound version have an address', async () => {
  const s = lumen(archive, [described, ...['../4', '4/..', 'v4', '4.1.0.1', ''].map((version, n) => ({ ...garden, id: `garden-${'abcde'[n]}`, version })), garden]);
  try {
    expect((await s.list()).map(({ id }) => id)).toEqual(['garden']);
    for (const sent of [{ id: 7 }, { id: '../x' }]) await expect(s.request('/download', 'POST', sent)).rejects.toThrow();
    expect(s.asked).toHaveLength(0);
  } finally { s.close(); }
});
