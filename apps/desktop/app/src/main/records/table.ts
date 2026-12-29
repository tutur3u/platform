import type { OwnAnswer } from '../../shared/own-calls.ts';
import { type EngineNow, LIMIT_MS, send } from '../engine/calls.ts';
import { lockTurn } from '../lock/state.ts';
import type { Page } from '../pages/bridge.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import { TABLE } from '../pages/table.ts';

// The surface of Shared base's EngineHost used by this page.
type Host = {
  engine(): EngineNow | null;
  start(current?: () => boolean): Promise<boolean>;
  project(page: Page, engine: EngineNow): Promise<string>;
  isOpen(): boolean;
  turn(): () => boolean;
};

const failed = { ok: false, why: 'failed' } as const;
const cancelled = { ok: true, value: { code: 'cancelled' } } as const;
const names = ['records.list', 'records.matches', 'records.detail'] as const;
type Read = 'collections' | 'all' | 'matches' | 'record';

function prepare(key: Read, given: unknown) {
  const row = TABLE.get(key);
  if (!row || row.changes || row.everywhere) throw new Error();
  // These four checks are project independent. Validate before starting anything.
  const values = row.values(given, '');
  // The engine searches the first 200 characters only.
  if (key === 'matches' && String(values.q).length > 200) throw new Error();
  const request = row.request(values);
  if (request.method !== 'GET') throw new Error();
  return { row, request, values };
}

type Summary = {
  id: string;
  collectionId: string;
  title: string;
  updatedAt: number;
};

/** All three requests read only the project bound by main to this page. */
export function createRecordsTable(host: Host): OwnTable {
  let running = 0;
  return {
    names,
    async run(name, given, current, page): Promise<OwnAnswer> {
      if (running >= 4 || !current() || !host.isOpen()) return failed;
      const turn = lockTurn();
      // The same page and engine can survive sign-out and sign-in.
      const sameAccount = host.turn();
      const refused = () => (sameAccount() ? failed : cancelled);
      const active = () =>
        sameAccount() &&
        current() &&
        page.isCurrent() &&
        host.isOpen() &&
        lockTurn() === turn;
      running++;
      try {
        const key =
          name === 'records.list'
            ? 'all'
            : name === 'records.matches'
              ? 'matches'
              : name === 'records.detail'
                ? 'record'
                : null;
        if (!key || !active()) return refused();
        const first = prepare(key, given);
        const before = host.engine();
        if (!before) {
          const started = await host.start(active);
          if (!active() || !started) return refused();
        }
        const engine = before ?? host.engine();
        if (!engine || !active()) return refused();
        const still = () => active() && host.engine() === engine;
        const project = await host.project(page, engine);
        if (!still() || !project || (page.project && page.project !== project))
          return refused();

        const signal = AbortSignal.timeout(LIMIT_MS);
        const read = async ({ row, request }: ReturnType<typeof prepare>) => {
          if (!still()) throw new Error();
          const raw = await send(engine, request, project, row, signal);
          if (!still()) throw new Error();
          return row.answer(raw, project);
        };
        const result = await read(first);
        if (!still()) return refused();
        let value = result;
        if (key === 'all') {
          const collections = await read(prepare('collections', {}));
          if (!still()) return refused();
          // Keep source names, text excerpts and tags out of the list.
          const { records } = result as { records: Summary[] };
          value = {
            collections,
            records: records.map(({ id, collectionId, title, updatedAt }) => ({
              id,
              collectionId,
              title,
              updatedAt,
            })),
          };
        } else if (
          key === 'record' &&
          (result as { id: string }).id !== first.values.id
        ) {
          return refused();
        }
        // A deleted project cannot silently become the default project.
        const confirmed = await host.project(page, engine);
        if (!still() || confirmed !== project) return refused();
        return { ok: true, value };
      } catch {
        return refused();
      } finally {
        running--;
      }
    },
  };
}
