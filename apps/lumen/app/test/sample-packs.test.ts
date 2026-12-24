import { expect, test } from 'bun:test';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { pictureReader } from '../src/data/picture-words';
import { sampleAssets } from '../src/samples/assets';
import { Samples } from '../src/samples/catalog';
import { checkPack } from '../src/samples/check';
import { PackFiles } from '../src/samples/downloads';
import { SAMPLE_ASSETS, type SampleList, type SampleLoaded, type SamplePack } from '../src/samples/types';
import { dispatch } from '../src/server/router';
import type { Directory } from '../src/workspaces/catalog';
import { memoryKeychain, temporaryHome } from './helpers';
import { carries, CLIP, GARDEN, PICTURE, samplePackOf } from './sample-pack';
import { deck, shape, slide } from './slide-files';

const garden = samplePackOf();
const ids = async (files: ReturnType<typeof carries>) => (await new Samples(files).list()).map(({ id }) => id);

const assets = sampleAssets();
const manifest = await assets[`${SAMPLE_ASSETS}manifest.json`]!.body.json() as { format: number; packs: SamplePack[] };
/** Those whose zip is in the app. The others are downloaded, so the list must say which version. */
const carried = manifest.packs.filter(({ id }) => assets[`${SAMPLE_ASSETS}${id}.zip`]);

test('every pack that comes with Lumen can be opened or downloaded, and all of them are small enough', async () => {
  expect(manifest.format).toBe(1);
  expect(manifest.packs.length).toBeGreaterThan(0);
  // Looking at the list makes no folder.
  const folder = join(import.meta.dir, 'no-such-folder');
  expect((await new Samples(async () => assets, new PackFiles(folder)).list()).map(({ id }) => id)).toEqual(manifest.packs.map(({ id }) => id));
  expect(existsSync(folder)).toBe(false);
  for (const pack of manifest.packs) if (!carried.includes(pack)) expect(pack.version).toMatch(/^\d/);
  // Every zip belongs to a pack, and all of them stay small enough for the app.
  expect(Object.keys(assets).sort()).toEqual([...carried.map(({ id }) => `${SAMPLE_ASSETS}${id}.zip`), `${SAMPLE_ASSETS}manifest.json`].sort());
  expect(manifest.packs.reduce((sum, { bytes }) => sum + bytes, 0)).toBeLessThan(30 * 1024 * 1024);
});

for (const pack of carried) test(`the pack ${pack.id} is whole, readable, made up and without answers`, async () => {
  expect(await checkPack(pack, Buffer.from(await assets[`${SAMPLE_ASSETS}${pack.id}.zip`]!.body.arrayBuffer()))).toEqual([]);
}, 120_000);

test('the check finds what must not go out', async () => {
  const found = async (path: string, text: string | Uint8Array) => {
    const { pack, data } = samplePackOf({ ...GARDEN, [path]: text });
    return (await checkPack(pack, data)).join('\n');
  };
  expect(await checkPack(garden.pack, garden.data)).toEqual([]);
  expect(await found('a.txt', 'Write to lan@gmail.com')).toContain('gmail.com');
  expect(await found('a.md', 'See https://www.garden.org/beds and http://fine.example/x')).toBe('a.md: an address that someone may own: www.garden.org');
  expect(await found('a.html', '<a href="https://real.vn/x">here</a> it is')).toContain('real.vn');
  for (const phone of ['0912 345 678', '0912.345.678', '0912345678', '+84 912 345 678', '+1-202-555-0143', '+1 202.555-0143']) expect(await found('a.txt', `Call ${phone} now`)).toContain('someone may have');
  for (const plain of ['ext. 214', '000-555-0142', 'DEMO-0912345678', '2026-11-03 07:10', '05\n2026-10-17', '05 2026-10-17', '035 46.500 48']) expect(await found('a.txt', `Call ${plain} now`)).toBe('');
  expect(await found('a.txt', 'Who watered bed 4\non Monday?  Lan did.')).toContain('a question or its answer');
  expect(await found('garden-ANSWERS.md', 'Bed 4')).toContain('a question or its answer');
  expect(await found('a.txt', 'Saved in /Users/someone/Desktop')).toContain('a folder of the computer');
  expect(await found('a.txt', 'x'.repeat(20_001))).toContain('more than a record holds');
  expect(await found('a.txt', ' ')).toContain('nothing to read');
  // Files that Lumen may not read yet are looked through as well.
  const slides = (text: string) => deck([slide(shape(text))]);
  const mail = (body: string, encoding = '8bit') => `From: lan@garden.example\r\nSubject: Beds\r\nContent-Transfer-Encoding: ${encoding}\r\n\r\n${body}`;
  expect(await found('a.eml', mail('Bed 4 is wet.'))).toBe('');
  expect(await found('a.eml', mail('Write to lan@real.vn'))).toContain('real.vn');
  expect(await found('a.eml', mail(Buffer.from('Write to lan@real.vn').toString('base64'), 'base64'))).toContain('real.vn');
  expect(await found('a.eml', mail('Write to lan=40re=\r\nal.vn', 'quoted-printable'))).toContain('real.vn');
  expect(await found('a.pptx', slides('See www.garden.org'))).toContain('someone may own: garden.org');
  expect(await found('a.png', PICTURE)).toBe('');
  expect(await found('a.png', 'no picture')).toBe('a.png: a picture that cannot be shown');
  expect(await found('a.png', Buffer.concat([PICTURE, Buffer.from('Exif\0')]))).toBe('a.png: notes of a camera');
  expect(await found('a.mp4', CLIP)).toBe('');
  expect(await found('a.mp4', 'no video')).toBe('a.mp4: a video that cannot be played');
  expect(await found('a.mp4', Buffer.concat([CLIP, Buffer.from('\xa9xyz', 'latin1')]))).toBe('a.mp4: the place where it was made');
  expect(await checkPack({ ...garden.pack, answers: ['Lan'] } as SamplePack, garden.data)).toEqual(['more than questions: answers']);
});

test('an unknown or damaged pack is left out and the others stay', async () => {
  const named = (id: string, change: object = {}, data: Buffer | undefined = garden.data) => ({ pack: { ...garden.pack, id, ...change }, data });
  const broken = Buffer.from(garden.data);
  broken[40]! ^= 1;
  expect(await ids(carries([
    named('newer', { format: 2 }), named('unnamed', { name: { en: 'Only English' } }), named('changed', {}, broken), named('short', {}, garden.data.subarray(0, 60)),
    { pack: { ...garden.pack, id: 'absent' } }, named('../up'), named('counted', { files: { txt: 9 } }), named('sized', { unpacked: 3 }), named('elsewhere', { preview: ['other.txt'] }),
    { pack: null }, { pack: 'garden' }, garden, garden, named('more', { later: true }),
  ]))).toEqual(['garden', 'more']);
  for (const [path, text] of [['../out.txt', 'x'], ['/etc/out.txt', 'x'], ['a/../../out.txt', 'x'], ['C:/out.txt', 'x'], ['run.exe', 'x'], ['.hidden.txt', 'x']] as const) {
    expect(await ids(carries([samplePackOf({ ...GARDEN, [path]: text })]))).toEqual([]);
  }
  expect(await ids(carries([garden], 2))).toEqual([]);
  expect(await ids(async () => ({}))).toEqual([]);
  expect(await ids(async () => ({ [`${SAMPLE_ASSETS}manifest.json`]: { body: '{"format":1,"pa' } }))).toEqual([]);
});

function lumen(files = carries([garden, { pack: { ...garden.pack, id: 'orchard', name: { en: 'Orchard', vi: 'Vườn cây' } }, data: garden.data }]), temporary = temporaryHome()) {
  const app = openApp(temporary.home, { keychain: memoryKeychain(), logsPath: ':memory:', samples: files });
  const request = <T>(path: string, body?: object, project?: string, method = body ? 'POST' : 'GET') => dispatch(app.routes, new Request(`http://localhost/api/${path}`, {
    method, body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...(project && { 'x-lumen-project': project }) },
  })) as Promise<T>;
  return {
    app, home: temporary.home, request,
    load: (id: string, locale = 'en', again?: true) => request<SampleLoaded>(`samples/${id}/load`, { locale, again }),
    list: async () => (await request<Directory>('workspaces')).workspaces.map(({ name, projects }) => ({ name, projects: projects.map((item) => [item.name, item.sample]) })),
    close: () => { app.close(); temporary.cleanup(); },
  };
}

test('a pack says which of its files Lumen does not read, and still shows them', async () => {
  const mixed = samplePackOf({ ...GARDEN, 'photos/bed.png': PICTURE, 'camera/gate.mp4': CLIP }, { preview: ['photos/bed.png', 'camera/gate.mp4'] });
  const s = lumen(carries([mixed]));
  try {
    const [pack] = (await s.request<SampleList>('samples')).packs;
    // What can be read is what the import itself reads, so this list gets shorter with it.
    expect(pack!.unread).toEqual((['png', 'mp4'] as const).filter((type) => type !== 'png' || !pictureReader()));
    expect(pack!.unread).toContain('mp4');
    const file = async (path: string) => Buffer.from(await (await s.request<Response>(`samples/garden/file?${new URLSearchParams({ path })}`)).arrayBuffer());
    expect(await file('photos/bed.png')).toEqual(PICTURE);
    expect(await file('camera/gate.mp4')).toEqual(CLIP);
    await expect(s.request(`samples/garden/text?${new URLSearchParams({ path: 'camera/gate.mp4' })}`)).rejects.toThrow('data_file_format');
  } finally { s.close(); }
});

test('a pack becomes a project of its own, read like any zip, and deleting it takes nothing else', async () => {
  const s = lumen();
  try {
    await s.request('collections/default-notes/records', { data: { title: 'My own note' } });
    const { project, source } = await s.load('garden');
    expect(source).toBeString();
    expect(await s.list()).toEqual([{ name: 'Personal', projects: [['General', undefined]] }, { name: 'Sample collections', projects: [['Community garden', 'garden']] }]);
    // Opening it again leads to the same project. Another one joins the same workspace.
    expect(await s.load('garden', 'vi')).toEqual({ project });
    const other = await s.load('orchard', 'vi');
    expect((await s.list())[1]).toEqual({ name: 'Sample collections', projects: [['Community garden', 'garden'], ['Vườn cây', 'orchard']] });

    await s.request('mind/run', {}, project);
    let files = { done: 0 };
    for (let tries = 0; tries < 200 && files.done < 4; tries++) {
      await Bun.sleep(50);
      files = (await s.request<{ sources: { files: { done: number } }[] }>('mind/sources', undefined, project)).sources[0]!.files;
    }
    expect(files).toMatchObject({ done: 4, failed: 0, skipped: 0 });
    // Neither the questions nor anything else about the pack is among what can be searched there.
    const saved = readdirSync(join(s.home, 'projects', project), { recursive: true }).map(String);
    expect(saved.filter((name) => name.includes('manifest') || name.endsWith('.json'))).toEqual([]);
    const found = await s.request<{ total: number }>(`collections/default-notes/records`);
    expect(found.total).toBe(1);

    await expect(s.request(`workspaces/${project}/delete`, { name: 'General' })).rejects.toThrow('workspace_confirm');
    expect(await s.request<{ ids: string[] }>(`workspaces/${project}/delete`, { name: 'Community garden' })).toEqual({ ids: [project] });
    expect((await s.list())[1]).toEqual({ name: 'Sample collections', projects: [['Vườn cây', 'orchard']] });
    expect((await s.request<{ total: number }>('collections/default-notes/records')).total).toBe(1);
    // It can be opened anew, and the deleted one still comes back as a sample.
    const again = await s.load('garden');
    expect(again.project).not.toBe(project);
    await s.request(`deleted-projects/${project}/restore`, {});
    expect((await s.list())[1]!.projects).toContainEqual(['Community garden 2', 'garden']);
    expect(other.project).not.toBe(project);
  } finally { s.close(); }
});

test('a pack that cannot be filled leaves no project behind, and only its own goes', async () => {
  const s = lumen();
  try {
    const before = await s.list();
    const route = s.app.routes.find((item) => item.method === 'POST' && item.path === '/api/mind/sources/upload')!;
    const works = route.handle;
    // The second one is refused by the route itself, so it stands in the history of the new project.
    for (const [handle, reason] of [[() => { throw new Error('disk full'); }, 'disk full'], [(request) => works({ ...request, body: { ...request.body, data: 5 } }), 'invalid_request']] as [typeof works, string][]) {
      route.handle = handle;
      await expect(s.load('garden')).rejects.toThrow(reason);
    }
    route.handle = works;
    expect(await s.list()).toEqual(before);
    expect((await s.request<{ projects: unknown[] }>('deleted-projects')).projects).toEqual([]);
    expect(existsSync(join(s.home, 'projects')) ? readdirSync(join(s.home, 'projects')) : []).toEqual([]);
    // What somebody put into it in another window meanwhile is not erased with it.
    let project = '';
    const written = { note: () => s.request('collections/default-notes/records', { data: { title: 'Water bed 4' } }, project), chat: () => s.request('chat', { title: 'Beds' }, project) };
    for (const write of Object.values(written)) {
      route.handle = async (request) => { project = request.project!; await write(); throw new Error('disk full'); };
      await expect(s.load('garden')).rejects.toThrow('disk full');
      route.handle = works;
      expect(await s.list()).toEqual(before);
      expect((await s.request<{ projects: { id: string }[] }>('deleted-projects')).projects.map(({ id }) => id)).toContain(project);
    }
    const [, note] = (await s.request<{ projects: { id: string }[] }>('deleted-projects')).projects;
    await s.request(`deleted-projects/${note!.id}/restore`, {});
    expect((await s.request<{ total: number }>('collections/default-notes/records', undefined, note!.id)).total).toBe(1);
    await s.request(`workspaces/${note!.id}/delete`, { name: 'Community garden' });
    const [first, second] = await Promise.allSettled([s.load('garden'), s.load('orchard')]);
    expect(first.status).toBe('fulfilled');
    expect(second).toMatchObject({ status: 'rejected', reason: { code: 'sample_busy' } });
    await expect(s.load('nothing')).rejects.toThrow('sample_missing');
    await expect(s.load('garden', 'fr')).rejects.toThrow('invalid_request');
  } finally { s.close(); }
});

/** Lumen closes while a pack is being opened: before its zip is in the project, or right after. */
async function closedHalfway(at: 'before' | 'after') {
  const temporary = temporaryHome();
  const first = lumen(undefined, temporary);
  await first.request('collections/default-notes/records', { data: { title: 'My own note' } });
  const route = first.app.routes.find((item) => item.method === 'POST' && item.path === '/api/mind/sources/upload')!;
  const works = route.handle;
  const reached = Promise.withResolvers<void>();
  route.handle = async (request) => {
    if (at === 'after') await works(request);
    reached.resolve();
    return await new Promise<never>(() => undefined);
  };
  void first.load('garden');
  await reached.promise;
  // While it is still being filled it is not offered as left halfway.
  expect((await first.request<SampleList>('samples')).packs[0]).not.toHaveProperty('unfinished');
  first.app.close();
  const s = lumen(undefined, temporary);
  const sources = async (project: string) => (await s.request<{ sources: { name: string }[] }>('mind/sources', undefined, project)).sources.map(({ name }) => name);
  const marked = async () => (await s.request<Directory>('workspaces')).workspaces.flatMap(({ projects }) => projects).filter(({ sample }) => sample);
  const own = async () => (await s.request<{ records: { data: { title: string } }[] }>('collections/default-notes/records')).records.map(({ data }) => data.title);
  return { ...s, sources, marked, own };
}

for (const at of ['before', 'after'] as const) {
  test(`a pack that was left halfway ${at} its files were in is marked at the next start and can be continued`, async () => {
    const s = await closedHalfway(at);
    try {
      const [half, ...others] = await s.marked();
      expect(others).toEqual([]);
      expect(half).toMatchObject({ name: 'Community garden', sample: 'garden', unfinished: true });
      expect((await s.request<SampleList>('samples')).packs[0]).toMatchObject({ project: half!.id, unfinished: true });
      expect(await s.sources(half!.id)).toEqual(at === 'after' ? ['Community garden.zip'] : []);

      // In the other language too it is the same project, with the zip in it once.
      const { project, source } = await s.load('garden', 'vi');
      expect(project).toBe(half!.id);
      expect(source).toBeString();
      expect(await s.sources(project)).toHaveLength(1);
      expect(await s.marked()).toEqual([expect.not.objectContaining({ unfinished: true })]);
      expect(await s.load('garden')).toEqual({ project });
      expect(await s.own()).toEqual(['My own note']);
    } finally { s.close(); }
  });
}

test('starting again after a stop removes only the marked project, which can still be restored', async () => {
  const s = await closedHalfway('before');
  try {
    const half = (await s.marked())[0]!;
    // A project of the person with the same name, next to it in the same workspace.
    const mine = await s.request<{ id: string }>('workspaces', { workspaceId: half.workspaceId, name: 'Community garden 2' });
    const { project } = await s.load('garden', 'en', true);
    expect(project).not.toBe(half.id);
    expect((await s.marked()).map(({ id }) => id)).toEqual([project]);
    expect((await s.request<{ projects: { id: string }[] }>('deleted-projects')).projects.map(({ id }) => id)).toEqual([half.id]);
    expect((await s.request<Directory>('workspaces')).workspaces.flatMap(({ projects }) => projects).map(({ id }) => id)).toContain(mine.id);
    expect(await s.own()).toEqual(['My own note']);
    // Restored, it does not stand in the way of the finished one.
    await s.request(`deleted-projects/${half.id}/restore`, {});
    expect((await s.request<SampleList>('samples')).packs[0]).toMatchObject({ project });
    expect(await s.load('garden')).toEqual({ project });
  } finally { s.close(); }
});
