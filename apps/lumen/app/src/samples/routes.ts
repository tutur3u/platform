import type { Database } from 'bun:sqlite';
import { randomUUID } from 'node:crypto';
import { LumenError } from '../errors';
import type { Logger } from '../logs/logger';
import type { FileState, Source } from '../mind/types';
import type { Route, RouteRequest } from '../server/router';
import { type Catalog, freeName, type LocalProject } from '../workspaces/catalog';
import type { ProjectTrash } from '../workspaces/trash';
import { tableKind } from '../previews/kinds';
import type { TablePreview } from '../previews/table-types';
import { readApart } from '../data/text-extract';
import type { Reading } from '../mind/import-many';
import type { Picker } from '../mind/picker';
import { type Samples, unreadIn } from './catalog';
import type { Downloads } from './downloads';
import { SWITCHES } from '../switches';
import { savePacks, type SavedFolder, showSaved } from './save';
import { markSample, type SampleMark, sampleProjects } from './projects';
import type { SampleContents, SampleList, SampleLoaded, SamplePack, SampleSaved } from './types';

const PART = 6 * 1024 * 1024;
const UPLOAD = '/api/mind/sources/upload';
/** The workspace that packs share, so they stand apart from a person's own projects. */
const SPACE = { en: 'Sample collections', vi: 'Bộ dữ liệu mẫu' };
const SAVING = {
  en: { prompt: 'Choose where the new folder goes', unfinished: (name: string) => `${name} (not finished)` },
  vi: { prompt: 'Chọn nơi đặt thư mục mới', unfinished: (name: string) => `${name} (chưa xong)` },
};
/** So many saved folders can still be shown. */
const SHOWN = 20;
/** Runs a program of the system and says how it ended. */
export type Run = (command: string[]) => Promise<number>;
const system: Run = (command) => Bun.spawn(command, { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' }).exited;

/**
 * Packs become projects of their own through the routes that everything else uses: making a project, reading a zip and,
 * when that fails, deleting exactly the project that was just made. A project is marked before anything goes into it, so
 * one that was left halfway is known at the next start and can be continued or removed.
 */
export function sampleRoutes({ samples, downloads, db, catalog, trash, logger, routes, pick, home, run = system }: {
  samples: Samples; downloads: Downloads; db: Database; catalog: Catalog; trash: ProjectTrash; logger: Pick<Logger, 'log'>; routes: Route[];
  pick: Picker; /** Lumen's own data. */ home: string; run?: Run;
}): Route[] {
  const ask = async <T>(method: Route['method'], path: string, request: Partial<RouteRequest>) => {
    const route = routes.find((item) => item.method === method && item.path === path);
    if (!route) throw new LumenError('not_found', 404);
    return await route.handle({ params: {}, query: new URLSearchParams(), body: {}, ...request }) as T;
  };
  const projects = () => catalog.list().workspaces.flatMap((item) => item.projects);
  const mark = (project: string, value: SampleMark) => markSample(db, project, value, new Set([...projects(), ...trash.list()].map(({ id }) => id)));
  /** The project of a pack. One that is finished counts before one that is not. */
  const holding = (pack: string) => {
    const marks = sampleProjects(db);
    const all = projects().filter(({ id }) => marks[id]?.pack === pack).map((project) => ({ project, unfinished: marks[project.id]!.unfinished }));
    return all.find(({ unfinished }) => !unfinished) ?? all[0];
  };
  /** In the workspace of the packs that are there already, or a new one. */
  const make = (name: string, language: 'en' | 'vi') => {
    const { workspaces } = catalog.list();
    const marks = sampleProjects(db);
    const space = workspaces.find((item) => item.projects.some(({ id }) => marks[id]));
    return ask<LocalProject>('POST', '/api/workspaces', { body: space
      ? { workspaceId: space.id, name: freeName(space.projects, name) }
      : { name: freeName(workspaces, SPACE[language]), project: name } });
  };
  const remove = ({ id, name }: LocalProject) => ask('POST', '/api/workspaces/:id/delete', { params: { id }, body: { name } });
  const fill = async (project: string, name: string, zip: Buffer) => {
    let id: string | undefined;
    for (let offset = 0; ; offset += PART) {
      const last = offset + PART >= zip.length;
      const reply = await ask<{ id: string; sources?: Source[] }>('POST', UPLOAD, { project,
        body: { ...(id && { id }), name, offset, data: zip.subarray(offset, offset + PART).toString('base64'), last } });
      id = reply.id;
      if (last) return reply.sources?.[0]?.id;
    }
  };
  /** The zip that got into the project before Lumen was closed. */
  const filled = async (project: string, { name }: SamplePack) => {
    const { sources } = await ask<{ sources: Source[] }>('GET', '/api/mind/sources', { project });
    return sources.find((source) => source.kind === 'zip' && [`${name.en}.zip`, `${name.vi}.zip`].includes(source.name));
  };
  const takeBack = async (project: LocalProject) => {
    const { id } = project;
    try {
      // Another window can have put something into it by now. Then it waits where every deleted project waits.
      await remove(project);
      if (trash.untouched(id, `POST ${UPLOAD}`)) await ask('DELETE', '/api/deleted-projects/:id', { params: { id } });
    } catch (error) {
      logger.log('error', 'app', 'sample_left', 'A sample project that could not be filled is still there', { id, error: error instanceof LumenError ? error.code : 'error' });
    }
  };
  /** A pack that is not on this computer is downloaded first, whatever it is needed for. */
  const need = async (id: string) => {
    const pack = await samples.find(id);
    if (!await samples.where(pack)) await downloads.need(pack);
    return pack;
  };
  let busy: string | undefined;
  let saving = false;
  const saved = new Map<string, SavedFolder>();
  return [
    { method: 'GET', path: '/api/samples', handle: async (): Promise<SampleList> =>
      ({ packs: await Promise.all((await samples.list()).map(async (item) => {
        let where = await samples.where(item);
        const download = where ? undefined : await downloads.state(item);
        // The last of it can have come between the two questions.
        if (!where && !download) where = await samples.where(item);
        const pack = { ...item, unread: unreadIn(item), here: Boolean(where), ...(where === 'downloaded' && { downloaded: true as const }), ...(download && { download }) };
        const there = holding(pack.id);
        // While it is being filled it is neither there nor left halfway.
        return there && !(there.unfinished && busy === pack.id) ? { ...pack, project: there.project.id, ...(there.unfinished && { unfinished: true as const }) } : pack;
      })) }) },
    // It goes on without a page. The list says how far it is, and why one did not come.
    { method: 'POST', path: '/api/samples/download', bodyLimit: 128, optionalBody: true, handle: async ({ body }) => {
      if (body.id !== undefined && typeof body.id !== 'string') throw new LumenError('invalid_request');
      const wanted = body.id === undefined ? await samples.list() : [await samples.find(body.id)];
      for (const pack of wanted) if (!await samples.where(pack)) await downloads.begin(pack);
      return { ok: true };
    } },
    { method: 'POST', path: '/api/samples/:id/stop', optionalBody: true, handle: async ({ params }) => { downloads.stop(await samples.find(params.id!)); return { ok: true }; } },
    // Only the files that were downloaded. A project that was opened from them has its own.
    { method: 'DELETE', path: '/api/samples/:id/download', handle: async ({ params }) => { await downloads.remove(await samples.find(params.id!)); return { ok: true }; } },
    { method: 'GET', path: '/api/samples/:id/text', handle: async ({ params, query, signal }) => ({ text: await samples.text(params.id!, query.get('path') ?? '', signal) }) },
    { method: 'GET', path: '/api/samples/:id/files', handle: async ({ params }): Promise<SampleContents> => {
      const { pack, files } = await samples.contents(params.id!);
      const there = holding(pack.id);
      if (!there || there.unfinished) return { files };
      const project = there.project.id;
      const source = await filled(project, pack);
      // Pictures are read after the texts, when it already counts as read.
      const left = source && (await ask<Reading>('GET', '/api/mind/reading', { project })).sources.find(({ id }) => id === source.id)?.left;
      const reading = source && !source.paused && (source.scannedAt === null || Boolean(left));
      const known = new Map(source === undefined ? [] : (await ask<{ files: { path: string; state: FileState; recordId: string | null }[] }>('GET', '/api/mind/sources/:id/files', { project, params: { id: source.id } }))
        .files.map((file) => [file.path, file]));
      return { project, files: files.map((file) => {
        const row = known.get(file.path);
        // Without its zip in the project nothing of it is read any more, and a project of an earlier version has not every file.
        if (!row) return reading && file.read ? { ...file, waiting: true as const } : file;
        return row.state === 'done' && row.recordId ? { ...file, record: row.recordId } : file.read ? { ...file, left: true as const } : file;
      }) };
    } },
    { method: 'GET', path: '/api/samples/:id/file', handle: async ({ params, query }) =>
      new Response(new Uint8Array((await samples.read(params.id!, query.get('path') ?? '')).bytes), { headers: { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment' } }) },
    { method: 'GET', path: '/api/samples/:id/table', handle: async ({ params, query, signal }) => {
      const { name, bytes } = await samples.read(params.id!, query.get('path') ?? '');
      const kind = tableKind(name);
      if (!kind) throw new LumenError('data_file_format', 415);
      return readApart<TablePreview>(bytes, `table:${kind}`, signal);
    } },
    { method: 'POST', path: '/api/samples/:id/load', bodyLimit: 128, handle: async ({ params, body }): Promise<SampleLoaded> => {
      if (body.locale !== 'en' && body.locale !== 'vi' || body.again !== undefined && body.again !== true) throw new LumenError('invalid_request');
      if (busy) throw new LumenError('sample_busy', 409);
      const opened = holding((await samples.find(params.id!)).id);
      if (opened && !opened.unfinished) return { project: opened.project.id };
      // Another pack can be opened while this one is still on its way.
      await need(params.id!);
      if (busy) throw new LumenError('sample_busy', 409);
      busy = params.id!;
      try {
        const { pack, zip } = await samples.open(params.id!);
        const name = `${pack.name[body.locale]}.zip`;
        const there = holding(pack.id);
        if (there && !there.unfinished) return { project: there.project.id };
        if (there && !body.again) {
          // Something of the person can be in it by now, so it stays when this fails.
          const source = (await filled(there.project.id, pack))?.id ?? await fill(there.project.id, name, zip);
          mark(there.project.id, { pack: pack.id });
          return { project: there.project.id, source };
        }
        // It goes where every deleted project goes, and can be restored from there.
        if (there) await remove(there.project);
        const project = await make(pack.name[body.locale], body.locale);
        try {
          mark(project.id, { pack: pack.id, unfinished: true });
          const source = await fill(project.id, name, zip);
          mark(project.id, { pack: pack.id });
          return { project: project.id, source };
        } catch (error) {
          await takeBack(project);
          throw error;
        }
      } finally { busy = undefined; }
    } },
    { method: 'GET', path: '/api/samples/:id/zip', handle: async ({ params }) =>
      new Response(new Uint8Array((await samples.open(params.id!)).zip), { headers: { 'content-type': 'application/zip', 'content-disposition': 'attachment' } }) },
    // The place comes from the window of the system alone. A request says which packs, never where to.
    { method: 'POST', path: '/api/samples/save', bodyLimit: 128, handle: async ({ body }): Promise<SampleSaved> => {
      if (!SWITCHES.packSave) throw new LumenError('not_found', 404);
      if (body.locale !== 'en' && body.locale !== 'vi' || body.id !== undefined && typeof body.id !== 'string' || Object.keys(body).some((key) => key !== 'locale' && key !== 'id')) throw new LumenError('invalid_request');
      if (saving) throw new LumenError('sample_saving', 409);
      saving = true;
      try {
        const { locale, id } = body as { locale: 'en' | 'vi'; id?: string };
        const ids = id === undefined ? (await samples.list()).map((pack) => pack.id) : [id];
        if (!ids.length) throw new LumenError('sample_missing', 404);
        const name = id === undefined ? SPACE[locale] : (await samples.find(id)).name[locale];
        const chosen = await pick('place', SAVING[locale].prompt);
        if (!chosen?.length) return { cancelled: true };
        // A name with a line break in it would be read as two places.
        if (chosen.length > 1) throw new LumenError('sample_save_failed', 500);
        const packs = [];
        for (const one of ids) { await need(one); const { pack, files } = await samples.open(one); packs.push({ name: pack.name[locale], files }); }
        const folder = await savePacks({ chosen: chosen[0]!, name, unfinished: SAVING[locale].unfinished(name), packs, own: home });
        const token = randomUUID();
        saved.set(token, folder);
        if (saved.size > SHOWN) saved.delete(saved.keys().next().value!);
        return { saved: token, path: folder.path, finder: process.platform === 'darwin' };
      } finally { saving = false; }
    } },
    { method: 'POST', path: '/api/samples/show', bodyLimit: 128, handle: async ({ body }) => {
      const folder = typeof body.saved === 'string' ? saved.get(body.saved) : undefined;
      if (!folder) throw new LumenError('sample_saved_moved', 404);
      await showSaved(folder, run);
      return { ok: true };
    } },
  ];
}
