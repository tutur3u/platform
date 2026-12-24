import { z } from 'zod';
import type { Store } from '../db/store';
import { LumenError } from '../errors';
import { readingOf, unreadOf } from '../mind/import-many';
import { importOutcome } from '../mind/import-outcome';
import { importFiles, importReport, source, sourceRecords } from '../mind/import-report';
import { importRuns } from '../mind/import-runs';
import { FILE_KINDS, IMPORT_STATES } from '../mind/import-states';
import { closeResult, importResult, type QuestionMaker } from '../mind/import-result';
import type { Sources } from '../mind/sources';
import { stepsOf } from '../mind/step-log';
import type { ReviewService } from '../review/service';
import type { Route } from './router';

const agreed = z.strictObject({ seen: z.string().length(64) });
/** Whether the code is read too. `seen` stands for the records that go when it no longer is. */
const code = z.union([z.strictObject({ read: z.literal(true) }), z.strictObject({ read: z.literal(false), seen: z.string().length(64).optional() })]);

/** The page of one folder or zip: what it shows, and taking the import back. `again` lets Autopilot look at the source. */
export function importRoutes(store: Store, sources: Sources, review: ReviewService, again: (asked?: string) => void, questions?: () => QuestionMaker | undefined, allowed: () => boolean = () => false): Route[] {
  return [
    { method: 'GET', path: '/api/mind/reading', handle: () => readingOf(store, sources) },
    { method: 'GET', path: '/api/mind/import', handle: () => ({ result: importResult(store, sources, review, questions?.()) }) },
    { method: 'POST', path: '/api/mind/import/close', optionalBody: true, bodyLimit: 256, handle: () => {
      closeResult(store, Date.now(), allowed());
      return { result: null };
    } },
    { method: 'GET', path: '/api/mind/unread', handle: () => ({ sources: unreadOf(store, sources) }) },
    { method: 'GET', path: '/api/mind/sources/:id/report', handle: ({ params }) => importReport(store, sources, params.id!) },
    { method: 'GET', path: '/api/mind/sources/:id/outcome', handle: ({ params }) => importOutcome(store, sources, review, params.id!, questions?.()) },
    { method: 'GET', path: '/api/mind/sources/:id/records', handle: ({ params }) => sourceRecords(store, sources, params.id!) },
    { method: 'GET', path: '/api/mind/sources/:id/runs', handle: ({ params }) => importRuns(store, sources, params.id!) },
    { method: 'GET', path: '/api/mind/sources/:id/steps', handle: ({ params }) => stepsOf(store, params.id!, source(sources, params.id!).createdAt) },
    { method: 'GET', path: '/api/mind/sources/:id/removal', handle: ({ params, query }) => sources.plan(params.id!, query.get('of') === 'code') },
    { method: 'POST', path: '/api/mind/sources/:id/undo', bodyLimit: 256, handle: ({ params, body }) => {
      const input = agreed.safeParse(body);
      if (!input.success) throw new LumenError('invalid_request');
      return { sources: sources.undo(params.id!, input.data.seen) };
    } },
    { method: 'POST', path: '/api/mind/sources/:id/put-back', optionalBody: true, bodyLimit: 256, handle: ({ params }) => {
      void sources.putBack(params.id!, () => again());
      return { ok: true };
    } },
    ...['undo', 'put-back'].map((work): Route => ({ method: 'POST', path: `/api/mind/sources/:id/${work}/stop`, optionalBody: true, bodyLimit: 256, handle: ({ params }) => {
      sources.returning.stop(params.id!);
      return { ok: true };
    } })),
    { method: 'POST', path: '/api/mind/sources/:id/code', bodyLimit: 256, handle: async ({ params, body }) => {
      const input = code.safeParse(body);
      if (!input.success) throw new LumenError('invalid_request');
      if (input.data.read) { sources.code.read(params.id!); again(params.id!); } else await sources.code.leave(params.id!, input.data.seen);
      return { ok: true };
    } },
    { method: 'GET', path: '/api/mind/sources/:id/found', handle: ({ params, query }) => {
      const text = (key: string, most: number) => query.get(key)?.slice(0, most) || undefined;
      const given = query.get('state');
      const state = IMPORT_STATES.find((item) => item === given);
      const sort = query.get('kind');
      const kind = FILE_KINDS.find((item) => item === sort);
      if ((given && !state) || (sort && !kind)) throw new LumenError('invalid_request');
      return importFiles(store, sources, params.id!, { state, reason: text('reason', 64), folder: text('folder', 1_000), kind, q: text('q', 200), after: text('after', 4_096) });
    } },
  ];
}
