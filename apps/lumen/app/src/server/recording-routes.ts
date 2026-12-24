import { z } from 'zod';
import { LumenError } from '../errors';
import type { AuditInput } from '../audit/store';
import { SWITCHES } from '../switches';
import type { KeptSounds } from '../voice/kept-sounds';
import type { Recordings } from '../voice/recordings';
import { KEEP_DAYS, type KeepDays, SPOKEN_LANGUAGES, TRANSCRIPT_STYLES } from '../voice/types';
import type { Route } from './router';

/** The most sound in one request: a minute. While somebody speaks, the page sends about two seconds. */
const CHUNK_BYTES = 60 * 16_000 * 2;
const count = z.number().int().min(0);
const chosen = z.object({ model: z.string().max(100), style: z.enum(TRANSCRIPT_STYLES), language: z.enum(SPOKEN_LANGUAGES) });
const again = chosen.extend({ have: count, more: z.boolean().default(false), consent: z.literal(true).optional(), yes: z.uuid().optional() });
const takeBack = z.object({ yes: z.uuid() });
const sound = z.object({ at: count, have: count, audio: z.string().regex(/^[A-Za-z0-9+/]*={0,2}$/) });
const heard = z.object({ have: count });

function parsed<T>(schema: z.ZodType<T>, body: unknown) {
  const result = schema.safeParse(body);
  if (!result.success) throw new LumenError('invalid_request');
  return result.data;
}

/** Each of them, while the part is switched off, is an address that does not exist. */
const switched = (routes: Route[]): Route[] => routes.map((route) => ({ ...route, handle: (request) => {
  if (!SWITCHES.voiceKeep) throw new LumenError('not_found', 404);
  return route.handle(request);
} }));

/**
 * Dictation of any length. Like the other routes for sound these write their own audit
 * events, one for each recording. Nothing that was said is logged.
 * Google gets a recording only after `again` with its model and the person's `consent`, and never by itself.
 */
export function recordingRoutes(recordings: Recordings): Route[] {
  const path = '/api/voice/recordings';
  /** Which window asks. Not a secret: it keeps windows apart, and the session token keeps others out. */
  const from = (query: URLSearchParams) => (query.get('window') ?? '').slice(0, 64);
  return switched([
    { method: 'GET', path, handle: ({ query }) => ({ recordings: recordings.leftovers(), later: recordings.later(from(query)) }) },
    { method: 'POST', path, bodyLimit: 512, handle: ({ body, query }) => recordings.start(parsed(chosen, body), from(query)) },
    { method: 'GET', path: `${path}/:id`, handle: ({ params, query }) => recordings.look(params.id!, parsed(count, Number(query.get('have') ?? 0)), from(query)) },
    {
      method: 'POST', path: `${path}/:id/sound`, bodyLimit: Math.ceil(CHUNK_BYTES / 3) * 4 + 256,
      handle: ({ params, body, query }) => {
        const { at, have, audio } = parsed(sound, body);
        return recordings.add(params.id!, at, Buffer.from(audio, 'base64'), have, from(query));
      },
    },
    { method: 'POST', path: `${path}/:id/end`, bodyLimit: 64, handle: ({ params, body, query }) => recordings.end(params.id!, parsed(heard, body).have, from(query)) },
    { method: 'POST', path: `${path}/:id/again`, bodyLimit: 512, handle: ({ params, body, query }) => {
      const { have, more, consent, yes, ...choice } = parsed(again, body);
      return recordings.again(params.id!, choice, have, from(query), more, consent && yes);
    } },
    { method: 'POST', path: `${path}/:id/offered`, optionalBody: true, bodyLimit: 64, handle: ({ params }) => { recordings.offer(params.id!); return {}; } },
    { method: 'POST', path: `${path}/:id/release`, optionalBody: true, bodyLimit: 128, handle: ({ params, body, query }) => {
      recordings.letGo(params.id!, from(query), parsed(takeBack.partial(), body ?? {}).yes);
      return {};
    } },
    { method: 'POST', path: `${path}/:id/hold`, bodyLimit: 128, handle: ({ params, body }) => { recordings.hold(params.id!, parsed(takeBack, body).yes); return {}; } },
    { method: 'POST', path: `${path}/:id/keep`, optionalBody: true, bodyLimit: 64, handle: ({ params, query }) => ({ kept: recordings.keep(params.id!, from(query)) }) },
    { method: 'DELETE', path: `${path}/:id`, handle: ({ params, query }) => { recordings.remove(params.id!, from(query)); return {}; } },
  ]);
}

const linked = z.object({ ids: z.array(z.string().max(64)).min(1).max(200), chat: z.string().min(1).max(100), turn: z.string().min(1).max(100) });
const removal = z.union([z.object({ all: z.literal(true) }), z.object({ chat: z.string().min(1).max(100) })]);
const second = z.number().min(0).max(1e7);

/** Recordings that stay on this Mac. They leave it only as a file the person saves. */
export function keptSoundRoutes(kept: KeptSounds, audit: (event: AuditInput) => void, recordings?: Pick<Recordings, 'leftovers' | 'removeLeft'>): Route[] {
  const path = '/api/voice/kept';
  const removed = (count: number) => {
    if (count) audit({ actor: 'user', action: 'voice.recordings_deleted', outcome: 'accepted' });
    return list();
  };
  // Those that nobody took into a message are on the disk as well. Whoever deletes everything means them too.
  const list = () => {
    const { bytes, ...found } = kept.list();
    const waiting = recordings?.leftovers() ?? [];
    return { ...found, waiting, bytes: waiting.reduce((sum, item) => sum + item.bytes, bytes) };
  };
  return switched([
    { method: 'GET', path, handle: list },
    { method: 'GET', path: `${path}/:id/sound`, handle: async ({ params, query }) => {
      const { pcm, ...rest } = await kept.sound(params.id!, parsed(second, Number(query.get('from') ?? 0)));
      return { audio: pcm.toString('base64'), ...rest };
    } },
    { method: 'POST', path: `${path}/link`, bodyLimit: 16_384, handle: ({ body }) => {
      const { ids, chat, turn } = parsed(linked, body);
      kept.link(ids, chat, turn);
      return {};
    } },
    { method: 'POST', path: `${path}/days`, bodyLimit: 64, handle: ({ body }) => {
      const days = body.days as KeepDays | null;
      if (days !== null && !KEEP_DAYS.includes(days)) throw new LumenError('invalid_request');
      kept.keep(days);
      if (days === 0) recordings?.removeLeft();
      audit({ actor: 'user', action: 'voice.recordings_keep', outcome: days === null ? 'until_deleted' : `days_${days}` });
      return list();
    } },
    { method: 'POST', path: `${path}/delete`, bodyLimit: 256, handle: ({ body }) => {
      const what = parsed(removal, body);
      return removed('all' in what ? kept.removeAll() + (recordings?.removeLeft() ?? 0) : kept.removeChat(what.chat));
    } },
    { method: 'DELETE', path: `${path}/:id`, handle: ({ params }) => removed(kept.remove(params.id!)) },
  ]);
}
