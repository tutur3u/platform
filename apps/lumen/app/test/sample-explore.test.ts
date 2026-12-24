import { expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { sampleAssets } from '../src/samples/assets';
import { Samples } from '../src/samples/catalog';
import { SAMPLE_ASSETS, type SampleContents, type SampleList, type SampleLoaded } from '../src/samples/types';
import { wordsOf } from '../src/samples/words';
import { dispatch } from '../src/server/router';
import type { Source } from '../src/mind/types';
import type { TablePreview } from '../src/previews/table-types';
import type { Directory } from '../src/workspaces/catalog';
import { filesFor, openRows, treeOf } from '../src/ui/lib/file-tree';
import { memoryKeychain, temporaryHome } from './helpers';
import { carries, GARDEN, samplePackOf } from './sample-pack';

const MAIL = 'From: =?utf-8?b?TMO9IE3hu7kgSOG6oW5o?= <hanh@hopthu.example>\r\nTo: Garden\r\n <board@garden.example>\r\nX-Other: 1\r\nSubject: =?utf-8?q?B=E1=BB=93n_4?=\r\nContent-Type: text/plain; charset="utf-8"\r\n\r\nChào,\r\nBồn 4 khô.';
const PICTURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]);

function lumen() {
  const temporary = temporaryHome();
  const files = { ...GARDEN, 'mail/bed.eml': MAIL, 'plans/bed.png': PICTURE, 'letters/empty.txt': '   ' };
  const app = openApp(temporary.home, { keychain: memoryKeychain(), logsPath: ':memory:', samples: carries([samplePackOf(files, { preview: ['notes/monday.md'] })]) });
  const request = <T>(path: string, body?: object, project?: string) => dispatch(app.routes, new Request(`http://localhost/api/${path}`, {
    method: body ? 'POST' : 'GET', body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...(project && { 'x-lumen-project': project }) },
  })) as Promise<T>;
  const of = (part: string, path: string) => `samples/garden/${part}?${new URLSearchParams({ path })}`;
  return { files, request, of, close: () => { app.close(); temporary.cleanup(); } };
}

test('every file of a pack can be looked at before it is opened, and nothing outside of it', async () => {
  const s = lumen();
  try {
    const { files, project } = await s.request<SampleContents>('samples/garden/files');
    expect(project).toBeUndefined();
    expect(files.map(({ path }) => path).sort()).toEqual(Object.keys(s.files).sort());
    expect(files.filter(({ read }) => !read).map(({ path }) => path)).toContain('plans/bed.png');
    expect(files.every((file) => file.size > 0 && !file.record && !file.waiting)).toBe(true);
    for (const { path } of files) expect(Buffer.from(await (await s.request<Response>(s.of('file', path))).arrayBuffer())).toEqual(Buffer.from(s.files[path as keyof typeof s.files]));
    expect(await s.request(s.of('text', 'tables/beds.csv'))).toEqual({ text: GARDEN['tables/beds.csv'] });
    const { sheets } = await s.request<TablePreview>(s.of('table', 'tables/beds.csv'));
    expect(sheets[0]).toMatchObject({ total: 2, columns: [{ name: 'Bed' }, { name: 'Plant' }, { name: 'Watered' }] });
    expect((await s.request<{ text: string }>(s.of('text', 'mail/bed.eml'))).text).toContain('Bồn 4 khô.');
    await expect(s.request(s.of('text', 'plans/bed.png'))).rejects.toThrow('data_file_format');
    await expect(s.request(s.of('table', 'README.txt'))).rejects.toThrow('data_file_format');
    for (const part of ['text', 'file', 'table']) for (const path of ['../manifest.json', '/etc/hosts', 'notes', 'notes/../README.txt', 'garden.zip', '']) await expect(s.request(s.of(part, path))).rejects.toThrow('sample_missing');
    for (const part of ['files', 'text?path=README.txt']) await expect(s.request(`samples/other/${part}`)).rejects.toThrow('sample_missing');
    // Looking makes nothing.
    expect((await s.request<Directory>('workspaces')).workspaces.flatMap(({ projects }) => projects)).toHaveLength(1);
    expect((await s.request<SampleList>('samples')).packs[0]!.project).toBeUndefined();
  } finally { s.close(); }
});

test('once a pack has a project, its files lead to what was read there', async () => {
  const s = lumen();
  try {
    const { project } = await s.request<SampleLoaded>('samples/garden/load', { locale: 'en' });
    await s.request('mind/run', {}, project);
    let now = await s.request<SampleContents>('samples/garden/files');
    expect(now.project).toBe(project);
    for (let tries = 0; tries < 200 && now.files.some(({ waiting }) => waiting); tries++) { await Bun.sleep(50); now = await s.request<SampleContents>('samples/garden/files'); }
    const of = (path: string) => now.files.find((file) => file.path === path)!;
    expect(now.files.some(({ waiting }) => waiting)).toBe(false);
    for (const path of Object.keys(GARDEN)) {
      const { data } = await s.request<{ data: { title: string } }>(`records/${of(path).record}`, undefined, project);
      expect(data.title).toBeTruthy();
    }
    expect(of('letters/empty.txt')).toMatchObject({ read: true, left: true });
    expect(of('plans/bed.png')).toEqual({ path: 'plans/bed.png', size: PICTURE.length, read: false });
  } finally { s.close(); }
});

test('a project of an earlier version stays as it is when a newer one is listed', async () => {
  const temporary = temporaryHome();
  const start = (files: Record<string, string>) => {
    const app = openApp(temporary.home, { keychain: memoryKeychain(), logsPath: ':memory:', samples: carries([samplePackOf(files)]) });
    const request = <T>(path: string, body?: object, project?: string) => dispatch(app.routes, new Request(`http://localhost/api/${path}`, {
      method: body ? 'POST' : 'GET', body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...(project && { 'x-lumen-project': project }) },
    })) as Promise<T>;
    return { app, request };
  };
  const files = async ({ request }: ReturnType<typeof start>) => request<SampleContents>('samples/garden/files');
  try {
    const older = start(GARDEN);
    const { project } = await older.request<SampleLoaded>('samples/garden/load', { locale: 'en' });
    await older.request('mind/run', {}, project);
    for (let tries = 0; tries < 400 && (await files(older)).files.some(({ waiting }) => waiting); tries++) await Bun.sleep(25);
    // The folder counts as looked through a moment after its last file.
    for (let tries = 0; tries < 400 && (await older.request<{ sources: Source[] }>('mind/sources', undefined, project)).sources[0]!.scannedAt === null; tries++) await Bun.sleep(25);
    older.app.close();

    const newer = start({ ...GARDEN, 'notes/tuesday.md': 'It rained.' });
    try {
      const now = await files(newer);
      expect(now.project).toBe(project);
      // Nothing waits, so no page asks for ever.
      expect(now.files.find(({ path }) => path === 'notes/tuesday.md')).toEqual({ path: 'notes/tuesday.md', size: 10, read: true });
      expect(now.files.filter(({ record }) => record)).toHaveLength(Object.keys(GARDEN).length);
      expect(await newer.request<SampleLoaded>('samples/garden/load', { locale: 'en' })).toEqual({ project });
    } finally { newer.app.close(); }
  } finally { temporary.cleanup(); }
});

for (const [when, read, described] of [['once it was read', true, {}], ['while it was still being read', false, {}], ['from other files', true, { sha256: 'b'.repeat(64) }]] as const) {
  test(`a project that was opened when Lumen still carried the files goes on without them: ${when}`, async () => {
    const temporary = temporaryHome();
    const { pack, data } = samplePackOf();
    const asked: string[] = [];
    const start = (packs: Parameters<typeof carries>[0]) => {
      const app = openApp(temporary.home, { keychain: memoryKeychain(), logsPath: ':memory:', samples: carries(packs), fetch: async (input) => { asked.push(new Request(input).url); throw new Error('offline'); } });
      const request = <T>(path: string, body?: object, project?: string) => dispatch(app.routes, new Request(`http://localhost/api/${path}`, {
        method: body ? 'POST' : 'GET', body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...(project && { 'x-lumen-project': project }) },
      })) as Promise<T>;
      const known = async (project: string) => {
        const [source] = (await request<{ sources: Source[] }>('mind/sources', undefined, project)).sources;
        return { source: source!, files: (await request<{ files: { path: string; state: string; recordId: string | null }[] }>(`mind/sources/${source!.id}/files`, undefined, project)).files };
      };
      const done = async (project: string) => {
        await request('mind/run', {}, project);
        for (let tries = 0; tries < 400; tries++) {
          const { source, files } = await known(project);
          if (source.scannedAt !== null && files.length && files.every(({ state }) => state === 'done')) return files;
          await Bun.sleep(25);
        }
        throw new Error('not read');
      };
      return { app, request, done };
    };
    try {
      const older = start([{ pack, data }]);
      const { project } = await older.request<SampleLoaded>('samples/garden/load', { locale: 'en' });
      const before = read ? await older.done(project) : undefined;
      older.app.close();

      const newer = start([{ pack: { ...pack, version: '4', ...described } }]);
      try {
        expect((await newer.request<SampleList>('samples')).packs).toMatchObject([{ id: 'garden', here: false, project }]);
        expect(await newer.request<SampleLoaded>('samples/garden/load', { locale: 'vi' })).toEqual({ project });
        const files = await newer.done(project);
        if (before) expect(files).toEqual(before);
        expect(files.map(({ path }) => path).sort()).toEqual(Object.keys(GARDEN).sort());
        for (const { recordId } of files) expect((await newer.request<{ data: { title: string } }>(`records/${recordId}`, undefined, project)).data.title).toBeTruthy();
        expect((await newer.request<{ records: unknown[] }>('find?q=watered', undefined, project)).records).not.toHaveLength(0);
        // Its own files are enough: nothing was asked for, not even once.
        expect(asked).toEqual([]);
      } finally { newer.app.close(); }
    } finally { temporary.cleanup(); }
  });
}

test('a mail that Lumen does not read shows who wrote to whom, and other words stay as they are', () => {
  expect(wordsOf('a.EML', Buffer.from(MAIL))).toBe('From: Lý Mỹ Hạnh <hanh@hopthu.example>\nTo: Garden <board@garden.example>\nSubject: Bồn 4\n\nChào,\r\nBồn 4 khô.');
  const parts = 'Subject: x\r\nContent-Type: multipart/mixed; boundary=b\r\n\r\n--b\r\n';
  expect(wordsOf('a.eml', Buffer.from(parts))).toBe(parts);
  expect(wordsOf('a.eml', Buffer.from('no head at all'))).toBe('no head at all');
  expect(wordsOf('a.log', Buffer.from('Subject: x\n\ny'))).toBe('Subject: x\n\ny');
  for (const bytes of [[0xff, 0xfe, 1], [65, 0, 66]]) expect(() => wordsOf('a.bin', Buffer.from(bytes))).toThrow('data_file_format');
});

test('the tree has every file once, in an order a person expects', async () => {
  const files = ['Top/b 10.txt', 'Top/b 2.txt', 'Top/Đơn/Hóa đơn.pdf', 'Top/An/x.csv', 'Top/An/Deep/y.csv'].map((path) => ({ path }));
  const rows = treeOf(files);
  expect(rows.map(({ name, depth, count }) => [name, depth, count])).toEqual([['b 2.txt', 0, 1], ['b 10.txt', 0, 1], ['An', 0, 2], ['x.csv', 1, 1], ['Deep', 1, 1], ['y.csv', 2, 1], ['Đơn', 0, 1], ['Hóa đơn.pdf', 1, 1]]);
  expect(openRows(rows, new Set()).map(({ name }) => name)).toEqual(['b 2.txt', 'b 10.txt', 'An', 'Đơn']);
  expect(openRows(rows, new Set(['Top/An/Deep'])).map(({ name }) => name)).toEqual(['b 2.txt', 'b 10.txt', 'An', 'Đơn']);
  expect(openRows(rows, new Set(['Top/An'])).map(({ name }) => name)).toEqual(['b 2.txt', 'b 10.txt', 'An', 'x.csv', 'Deep', 'Đơn']);
  expect(filesFor(files, 'hoa DON').map(({ path }) => path)).toEqual(['Top/Đơn/Hóa đơn.pdf']);
  expect(filesFor(files, ' an ', 'csv')).toHaveLength(2);
  expect(filesFor(files, 'nothing')).toEqual([]);

  const assets = sampleAssets();
  const samples = new Samples(async () => assets);
  for (const { id, files: counts } of await samples.list()) {
    if (!assets[`${SAMPLE_ASSETS}${id}.zip`]) continue;
    const { files } = await samples.contents(id);
    expect(treeOf(files).flatMap(({ file }) => file?.path ?? []).sort()).toEqual(files.map(({ path }) => path).sort());
    expect(files).toHaveLength(Object.values(counts).reduce((sum, n) => sum + n, 0));
    expect(files.filter(({ path }) => /answer|solution|đáp[\s_-]?án/iu.test(path.normalize('NFC')))).toEqual([]);
  }
});
