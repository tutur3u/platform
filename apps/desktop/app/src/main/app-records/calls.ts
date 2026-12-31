import {
  RECORD_APPS,
  type RecordApp,
} from '../../shared/app-records/changes.ts';
import { isInBuild } from '../../shared/apps/only-in-dev.ts';
import type { OwnAnswer } from '../../shared/own-calls.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import { Changed } from '../this-mac/apps/entries.ts';
import { NotAllowed } from '../this-mac/fields.ts';
import { KeychainRefused } from '../this-mac/keys.ts';
import { StoreFull } from '../this-mac/leaf.ts';
import type { Earlier } from '../this-mac/place.ts';
import { NotAllDeleted } from '../this-mac/places.ts';
import type { AppRecords, Counted } from './records.ts';

const ASKS = [
  ...(['state', 'read', 'save'] as const),
  ...(['emptyTrash', 'deleteAll', 'goBack'] as const),
] as const;

/** The calls of one app. Its page reaches them, and no other page does. */
export const callsOf = (app: RecordApp): string[] =>
  ASKS.map((ask) => `${app}.${ask}`);

/** The values, if the page sent exactly these. */
function exactly(value: unknown, names: readonly string[]) {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return null;
  return Object.keys(value).sort().join() === [...names].sort().join()
    ? (value as Record<string, unknown>)
    : null;
}

/** The reason for the page, never a text from inside the app. */
function failure(error: unknown): OwnAnswer {
  if (error instanceof NotAllowed)
    return { ok: false, why: 'not-allowed', field: error.field };
  if (error instanceof Changed) return { ok: false, why: 'changed' };
  if (error instanceof StoreFull) return { ok: false, why: 'full' };
  if (error instanceof KeychainRefused) return { ok: false, why: 'keychain' };
  const { code } = (error ?? {}) as { code?: string };
  if (code === 'SQLITE_FULL' || code === 'ENOSPC')
    return { ok: false, why: 'disk-full' };
  return { ok: false, why: 'failed' };
}

/** Whether there is more now than the person was told of. */
const isMore = (now: Counted, told: Counted): boolean =>
  told.is === 'known' &&
  (now.is === 'known'
    ? now.entries > told.entries || now.trash > told.trash
    : now.is === 'unknown');

/**
 * What is `left` where files stay behind that nothing opens any more: for the
 * person all of it is gone, and the app deletes the rest at its next look.
 */
async function gone<Value>(
  deleting: Promise<Value>,
  left: Value
): Promise<Value> {
  try {
    return await deleting;
  } catch (error) {
    if (error instanceof NotAllDeleted) return left;
    throw error;
  }
}

/** What the pages of these apps may ask. A new name needs a security review. */
export function recordsTable(
  records: Pick<
    AppRecords,
    | 'state'
    | 'read'
    | 'save'
    | 'count'
    | 'deleteAll'
    | 'earlier'
    | 'goBack'
    | 'trash'
    | 'deleteForGood'
  >,
  /** Asks the person. No page can answer it. */
  sure: (app: RecordApp, count: Counted) => Promise<boolean>,
  /** The person chooses a state to go back to. No page does. Null: none. */
  choose: (app: RecordApp, all: readonly Earlier[]) => Promise<Earlier | null>,
  sureToEmpty: (app: RecordApp, count: number) => Promise<boolean>,
  /** Whether this version has the page of an app. */
  has: (app: RecordApp) => boolean = (app) => isInBuild(app)
): OwnTable {
  const refused: OwnAnswer = { ok: false, why: 'not-allowed' };
  // Without its page, no call reaches the records. The app itself still can.
  const apps = RECORD_APPS.filter((app) => has(app));
  const questions = apps.flatMap((app) => [
    `${app}.emptyTrash`,
    `${app}.deleteAll`,
    `${app}.goBack`,
  ]);
  return {
    names: apps.flatMap(callsOf),
    // One question at a time, and not while a file is copied in or out.
    asks: questions,
    afterClick: questions,
    async run(name, value, isCurrent) {
      const [first, ask] = name.split('.');
      const app = apps.find((one) => one === first);
      if (!app) return refused;
      try {
        if (ask === 'state')
          return exactly(value, [])
            ? { ok: true, value: await records.state(app) }
            : refused;
        if (ask === 'read') {
          const sent = exactly(value, ['name', 'given']);
          const { name: which, given } = sent ?? {};
          if (
            typeof which !== 'string' ||
            typeof given !== 'object' ||
            given === null ||
            Array.isArray(given)
          )
            return refused;
          const values = given as Record<string, unknown>;
          return { ok: true, value: await records.read(app, which, values) };
        }
        if (ask === 'emptyTrash') {
          if (!exactly(value, [])) return refused;
          // Exactly these: what lands in the trash later was not asked about.
          const ids = await records.trash(app);
          if (ids.length === 0 || !(await sureToEmpty(app, ids.length)))
            return { ok: true, value: false };
          const left = await gone(
            records.deleteForGood(app, ids, isCurrent),
            0
          );
          return { ok: true, value: { left } };
        }
        if (ask === 'deleteAll') {
          if (!exactly(value, [])) return refused;
          let told: Counted;
          let count = await records.count(app);
          // What was added while the question was open is asked about again.
          do {
            told = count;
            // False: there was nothing, or the person said no.
            if (told.is === 'nothing' || !(await sure(app, told)))
              return { ok: true, value: false };
            count = await records.count(app);
          } while (isMore(count, told));
          await gone(records.deleteAll(app, isCurrent), undefined);
          return { ok: true, value: true };
        }
        if (ask === 'goBack') {
          if (!exactly(value, [])) return refused;
          // Only out of a file that nobody can open. False: nothing changed.
          if ((await records.state(app)).is !== 'damaged')
            return { ok: true, value: false };
          const copy = await choose(app, await records.earlier(app));
          if (!copy) return { ok: true, value: false };
          await records.goBack(app, copy, isCurrent);
          return { ok: true, value: true };
        }
        const sent = exactly(value, ['request', 'changes']);
        if (ask !== 'save' || !sent) return refused;
        const { request, changes } = sent;
        return {
          ok: true,
          value: await records.save(app, request, changes, 'page', isCurrent),
        };
      } catch (error) {
        return failure(error);
      }
    },
  };
}
