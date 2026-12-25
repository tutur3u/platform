import { basename } from 'node:path';
import { z } from 'zod';
import type { ChatFiles } from '../chat-files/service';
import { typeOfFile } from '../chat-files/types';
import { pictureReader } from '../data/picture-run';
import { fetchPublicDocument } from '../data/url-source';
import { extractDocument } from '../data/text-extract';
import { RAW_MAX_BYTES } from '../data/raw-types';
import type { RelationshipStore } from '../db/relationships';
import { RECORD_ID } from '../domain/fields';
import type { Store } from '../db/store';
import { LumenError } from '../errors';
import type { Autopilot } from '../mind/autopilot';
import { classify, contact, dueDate, titled } from '../mind/capture';
import { PROFILE_FIELDS } from '../mind/profile';
import { dismissStep } from '../mind/overview';
import { largeFolder, written } from '../mind/large-folders';
import { type Picker, TOGETHER } from '../mind/picker';
import { AUTONOMY, type Captured, IDENTITY_NAMES, PROFILE_IDS, type ProfileKind } from '../mind/types';
import { DAILY_USD_MAX } from '../mind/spending';
import { REQUESTS_MAX } from '../shared/spending';
import { Studio } from '../studio/service';
import { STUDIO_LIMITS } from '../studio/types';
import { SWITCHES } from '../switches';
import type { Route } from './router';
import { asWritten } from '../secrets/hidden';

const base64 = z.string().min(1).regex(/^[A-Za-z0-9+/]*={0,2}$/);
const settings = z.strictObject({
  running: z.boolean(), autonomy: z.enum(AUTONOMY), recall: z.boolean(), ai: z.boolean(), aiChats: z.boolean(), aiQuestions: z.boolean(),
  aiDaily: z.number().int().min(1).max(100), aiDailyUsd: z.number().min(0.01).max(DAILY_USD_MAX).nullable(), locale: z.enum(['en', 'vi']), here: z.boolean(),
  everywhereUsd: z.number().min(0.01).max(DAILY_USD_MAX).nullable(), everywhereUnpriced: z.number().int().min(1).max(REQUESTS_MAX),
  seen: z.strictObject({ readers: z.array(z.strictObject({ provider: z.string().max(64), model: z.string().max(200), place: z.enum(['device', 'network', 'cloud']), address: z.string().max(500).optional() })).max(2),
    aiChats: z.boolean(), aiDaily: z.number(), aiDailyUsd: z.number().nullable() }),
}).partial();
const told = z.strictObject({ models: z.array(z.strictObject({ provider: z.string().max(200), model: z.string().max(200), place: z.enum(['network', 'cloud']), address: z.string().max(500).optional() })).min(1).max(4), yes: z.literal(true).optional() });
const capture = z.strictObject({ text: z.string().trim().min(1).max(20_000), as: z.enum(['note', 'task', 'memory', 'link', 'contact']).optional(),
  /** For words that quote something or were a record: the deletion for good the window heard of last. */
  heard: z.string().max(64).optional() });
/** The place of a file in a folder that was dropped, as "Harbour/Minutes/one.md". */
const inside = z.string().min(1).max(4_000).refine((path) => path.split('/').every((part) => part && part !== '.' && part !== '..'));
const upload = z.strictObject({ id: z.uuid().optional(), name: z.string().min(1).max(200), offset: z.number().int().min(0), data: base64, last: z.boolean() });
const profile = z.strictObject(Object.fromEntries(PROFILE_FIELDS.map(({ key }) => [key, z.string().max(20_000).nullable().optional()])));
const identity = z.union([
  z.strictObject({ record: z.string().regex(RECORD_ID).nullable().optional(), names: z.array(z.string().max(200)).max(IDENTITY_NAMES).optional() }),
  z.strictObject({ name: z.string().trim().min(1).max(200) }),
]);
/** Whether Lumen may read one file whose name says it may hold passwords or keys. */
const allow = z.strictObject({ path: z.string().min(1).max(4_096), allowed: z.boolean(), /** Only tries again what is allowed already. */ again: z.literal(true).optional() });
/** Try again: every file, those with one reason, or one file. */
const again = z.strictObject({ reason: z.string().regex(/^[a-z_]{1,64}$/).optional(), path: z.string().min(1).max(4_096).optional() });
/** `whole`: the person said yes to folders that hold nearly everything of them. `pictures`: where they connect it, they read that words in pictures are read too. */
const paths = z.strictObject({ paths: z.array(z.string().min(1).max(4_000)).min(1).max(50), whole: z.literal(true).optional(), pictures: z.literal(true).optional() });

function valid<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new LumenError('invalid_request');
  return result.data;
}
const kind = (value: string | undefined): ProfileKind => {
  if (value && Object.hasOwn(PROFILE_IDS, value)) return value as ProfileKind;
  throw new LumenError('not_found', 404);
};

export function mindRoutes(store: Store, mind: Autopilot, relationships: RelationshipStore, pick: Picker, originals: Pick<ChatFiles, 'add'>): Route[] {
  const studio = new Studio(store);
  /** What the person saw counted before they agreed that the records go too. Without it none goes. */
  const seen = (query: URLSearchParams) => {
    if (query.get('records') !== 'true') return undefined;
    const token = query.get('seen');
    if (!token) throw new LumenError('import_changed', 409);
    return token;
  };
  const changed = <T>(value: T): T => { mind.soon(); return value; };
  let picking = false;
  /** `added` names the sources that were not there before, so the page can open the new one. One of several that cannot be read does not hold up the others. */
  const connect = async (chosen: string[], agreed = false, pictures = false) => {
    const before = new Set(mind.sources.list().map(({ id }) => id));
    /** Only named, and connected when the person says so once more. */
    const whole = new Map<string, { name: string; path: string }>();
    const refused: { name: string; reason: string }[] = [];
    let named = 0;
    for (const path of new Set(chosen)) {
      const large = await largeFolder(path);
      if (large && !agreed) {
        // Asked for now, as it can have been removed while the ones before it were looked at. One that is there needs nothing.
        if (!mind.sources.list().some((source) => source.path === large.path)) { whole.set(large.path, large); named += 1; }
        continue;
      }
      try { await mind.sources.connect([large?.path ?? path], pictures); } catch (error) {
        if (chosen.length === 1 || !(error instanceof LumenError)) throw error;
        refused.push({ name: basename(written(path)) || path, reason: error.code });
      }
    }
    const sources = mind.sources.list();
    const added = sources.filter(({ id }) => !before.has(id)).map(({ id }) => id);
    return { sources, added, refused, whole: [...whole.values()], already: new Set(chosen).size - named - added.length - refused.length };
  };

  async function save(input: z.infer<typeof capture>, signal?: AbortSignal): Promise<Captured> {
    const unerased = () => { if (input.heard !== undefined) store.heardOf(input.heard); };
    const guess = classify(input.text);
    const plan = input.as && input.as !== guess.kind ? { kind: input.as, text: input.text } : guess;
    const add = (collection: string, data: Record<string, string>) => {
      const [record] = asWritten(() => store.createRecords(collection, [data], 'user'));
      mind.timeline.add({ kind: 'captured', recordId: record!.id, detail: plan.kind });
      return { kind: plan.kind, record: store.links.describe(record!.id)! };
    };
    if (plan.kind === 'ask') return { kind: 'ask' };
    unerased();
    if (plan.kind === 'task') {
      const { title, body } = titled(plan.text);
      const due = dueDate(plan.text);
      return add('default-tasks', { title, details: body === title ? '' : body, status: 'todo', ...(due ? { due_date: due } : {}) });
    }
    if (plan.kind === 'contact') return add('default-contacts', contact(plan.text));
    if (plan.kind === 'memory') {
      const { title } = titled(plan.text);
      const before = studio.library();
      const { entries } = studio.save({ revision: before.revision, kind: 'memory',
        title: title.slice(0, STUDIO_LIMITS.title), body: plan.text.slice(0, STUDIO_LIMITS.memory) });
      mind.timeline.add({ kind: 'captured', detail: 'memory' });
      // Undo deletes by this id. The time doesn't tell which one is new: two can share it, and a clock can be set back.
      return { kind: 'memory', memoryId: entries.find(({ id }) => !before.entries.some((entry) => entry.id === id))!.id };
    }
    if (plan.kind === 'link' && /^https?:\/\/\S+$/i.test(plan.text.trim())) {
      const page = await fetchPublicDocument(plan.text.trim(), signal);
      const read = await extractDocument(page.bytes, page.mime, signal);
      unerased();
      const { record, cut } = mind.sources.text(read.title ?? page.title ?? page.url, read.text, page.url);
      mind.timeline.add({ kind: 'captured', recordId: record.id, detail: 'link' });
      return { kind: 'link', record, cut };
    }
    const { title, body } = titled(plan.text);
    return { ...add('default-notes', { title, body: body === title ? '' : body }), kind: 'note' };
  }

  return [
    { method: 'GET', path: '/api/mind/status', handle: () => mind.status() },
    { method: 'GET', path: '/api/mind/overview', handle: () => mind.overview() },
    { method: 'GET', path: '/api/mind/questions', handle: ({ query }) => {
      const [locale, turn] = [query.get('locale') === 'vi' ? 'vi' as const : 'en' as const, query.get('turn')];
      return turn ? SWITCHES.nextQuestions ? mind.asking.after(turn, locale) : [] : mind.asking.shown(locale, query.get('collections')?.split(','));
    } },
    { method: 'GET', path: '/api/mind/questions/tour', handle: ({ query }) => mind.asking.tour(query.get('locale') === 'vi' ? 'vi' : 'en', query.get('collections')?.split(',')) },
    { method: 'POST', path: '/api/mind/questions', bodyLimit: 1_024, handle: ({ body }) => {
      const { remove, restore } = valid(z.strictObject({ remove: z.string().max(64).optional(), restore: z.string().max(64).optional() }), body);
      if (remove) mind.asking.remove(remove);
      if (restore) mind.asking.putBack(restore);
      return { ok: true };
    } },
    { method: 'GET', path: '/api/mind/steps', handle: () => mind.steps() },
    { method: 'POST', path: '/api/mind/steps', bodyLimit: 2_048, handle: ({ body }) => {
      const input = valid(z.strictObject({ key: z.string().min(1).max(300), restore: z.boolean().optional() }), body);
      dismissStep(store, input.key, input.restore === true);
      return { ok: true };
    } },
    { method: 'POST', path: '/api/mind/told', bodyLimit: 2_048, handle: ({ body }) => { const { models, yes } = valid(told, body); mind.tell(models, yes); return { ok: true }; } },
    { method: 'PUT', path: '/api/mind/settings', bodyLimit: 4_096, handle: ({ body }) => mind.configure(valid(settings, body)) },
    // What was asked for is read now. While Autopilot is paused nothing else is done.
    { method: 'POST', path: '/api/mind/read', optionalBody: true, handle: () => { void mind.run(); return mind.status(); } },
    { method: 'POST', path: '/api/mind/run', optionalBody: true, handle: () => { void mind.run(true); return mind.status(); } },
    { method: 'POST', path: '/api/mind/forget', optionalBody: true, handle: () => { mind.understanding.forget(); return { ok: true }; } },
    { method: 'GET', path: '/api/mind/timeline', handle: ({ query }) => {
      const asked = { kind: query.get('kind'), show: query.get('show'), source: query.get('source'), before: Number(query.get('before')) || undefined, limit: Number(query.get('limit')) || undefined };
      return {
        events: query.has('whole') ? mind.timeline.whole(asked, (run) => mind.improvements.made(run)) : mind.timeline.list(asked),
        activity: query.has('before') ? [] : mind.timeline.activity(),
      };
    } },
    { method: 'POST', path: '/api/mind/timeline/:id/undo', optionalBody: true, handle: ({ params }) => {
      const row = store.db.query("SELECT relationship_id AS link, record_id AS record, other_id AS other FROM mind_events WHERE id = ? AND kind = 'linked'").get(Number(params.id)) as
        { link: string | null; record: string; other: string } | null;
      if (!row?.link) throw new LumenError('not_found', 404);
      if (relationships.get(row.link).status !== 'active') throw new LumenError('learning_stale', 409);
      relationships.remove(row.link);
      mind.timeline.add({ kind: 'unlinked', recordId: row.record, otherId: row.other });
      return { ok: true };
    } },
    { method: 'GET', path: '/api/mind/profile', handle: () => ({ me: mind.profiles.get('me'), organization: mind.profiles.get('organization'), complete: mind.profiles.complete() }) },
    { method: 'PUT', path: '/api/mind/profile/:kind', bodyLimit: 131_072, handle: ({ params, body }) => {
      const which = kind(params.kind);
      const record = asWritten(() => mind.profiles.save(which, valid(profile, body)));
      mind.timeline.add({ kind: 'profile', recordId: record.id });
      return changed(record);
    } },
    { method: 'GET', path: '/api/mind/identity', handle: () => mind.me() },
    { method: 'PUT', path: '/api/mind/identity', bodyLimit: 16_384, handle: ({ body }) => {
      mind.identity.save(valid(identity, body));
      mind.identify();
      return mind.me();
    } },
    { method: 'GET', path: '/api/mind/sources', handle: () => ({ sources: mind.sources.list(), together: TOGETHER, pictures: Boolean(pictureReader()) }) },
    { method: 'POST', path: '/api/mind/sources', bodyLimit: 262_144, handle: async ({ body }) => { const input = valid(paths, body); return changed(await connect(input.paths, input.whole, input.pictures)); } },
    { method: 'POST', path: '/api/mind/sources/pick', bodyLimit: 1_024, handle: async ({ body }) => {
      const input = valid(z.strictObject({ kind: z.enum(['any', 'folder', 'zip']), prompt: z.string().min(1).max(400), button: z.string().max(40).optional(), pictures: z.literal(true).optional() }), body);
      if (picking) throw new LumenError('mind_picking', 409);
      picking = true;
      try {
        const chosen = await pick(input.kind, input.prompt, input.button) ?? [];
        return changed({ ...await connect(chosen, false, input.pictures), cancelled: !chosen.length });
      } finally { picking = false; }
    } },
    { method: 'POST', path: '/api/mind/sources/upload', bodyLimit: 12 * 1024 * 1024, handle: ({ body }) => changed(mind.sources.upload(valid(upload, body))) },
    { method: 'GET', path: '/api/mind/sources/:id/files', handle: ({ params, query }) => ({ files: mind.sources.files(params.id!, query.get('state')) }) },
    { method: 'POST', path: '/api/mind/sources/:id/retry', optionalBody: true, bodyLimit: 8_192, handle: ({ params, body }) => changed(mind.sources.retry(params.id!, valid(again, body ?? {}))) },
    { method: 'POST', path: '/api/mind/sources/:id/allow', bodyLimit: 8_192, handle: ({ params, body }) => { const { path, allowed, again } = valid(allow, body); return mind.allow(params.id!, path, allowed, again); } },
    { method: 'POST', path: '/api/mind/sources/:id/read-anyway', bodyLimit: 8_192, handle: async ({ params, body }) => changed(await mind.readAnyway(params.id!, valid(z.strictObject({ path: z.string().min(1).max(4_096) }), body).path)) },
    { method: 'PATCH', path: '/api/mind/sources/:id', bodyLimit: 256, handle: ({ params, body }) => {
      const input = valid(z.union([z.strictObject({ paused: z.boolean() }), z.strictObject({ pictures: z.boolean() })]), body);
      return changed({ sources: 'paused' in input ? mind.sources.pause(params.id!, input.paused) : mind.sources.seePictures(params.id!, input.pictures) });
    } },
    { method: 'DELETE', path: '/api/mind/sources/:id', handle: ({ params, query }) => ({ sources: mind.sources.remove(params.id!, seen(query)) }) },
    { method: 'POST', path: '/api/mind/capture', bodyLimit: 131_072, handle: async ({ body, signal }) => changed(await save(valid(capture, body), signal)) },
    { method: 'POST', path: '/api/mind/files', bodyLimit: Math.ceil(RAW_MAX_BYTES * 4 / 3) + 2_048, handle: async ({ body, signal }) => {
      const input = valid(z.strictObject({ name: z.string().min(1).max(300), data: z.union([base64, z.literal('')]).optional(), folder: inside.optional(), size: z.number().int().min(0).optional(), locale: z.string().max(10).optional() }), body);
      const bytes = input.data === undefined ? null : Buffer.from(input.data, 'base64');
      // A whole folder is read like a connected one, without its originals. A kind without a preview says why it is not read.
      if (!bytes || input.folder !== undefined || typeof typeOfFile(input.name, bytes) === 'string') return changed(await mind.sources.file(input.name, bytes, input.folder, input.size));
      // It has no folder to be read from later, so its original stays with Lumen.
      const { original, cut } = await originals.add(input.name, bytes, input.locale ?? 'en', signal);
      return changed({ record: store.links.describe(original.record)!, cut });
    } },
  ];
}
