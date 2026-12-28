import {
  Declined,
  type EngineNow,
  Failed,
  LIMIT_MS,
  send,
  shaped,
} from '../engine/calls.ts';
import { type Answer, Refused as WrongValue } from './check.ts';
import {
  type Projects,
  projects,
  type Request,
  type Row,
  TABLE,
} from './table.ts';

export type { EngineNow };

/** One loaded document. After a navigation, a crash or closing it is another. */
export type Page = {
  /** The route ends even if a shared document survives. */
  readonly route?: AbortSignal;
  /** Null for the main address, else the project that the address names. */
  readonly project: string | null;
  isCurrent(): boolean;
};

export type BridgeHost = {
  /** The version that the pages were made for. */
  version: string;
  engine(): EngineNow | null;
  /** Only samples are shown, and nothing of them stays. */
  readonly samples: boolean;
  /** False while the app is locked. */
  isOpen(): boolean;
  /** Whether the app's own files are still what they were. */
  maySend(): boolean | Promise<boolean>;
  /** Asks the person whether this project may use services again. */
  mayLetOut(project: string): Promise<boolean>;
};

const CALLS = 16;
const LIST_BYTES = 512 * 1_024;

export type Bridge = {
  call(
    page: Page,
    number: unknown,
    name: unknown,
    values: unknown
  ): Promise<Answer>;
  stop(page: Page, number: unknown): void;
  /** Ends everything that this page began. */
  end(page: Page): void;
  /** Whether the pages may be shown at this address. */
  hasProject(project: string): Promise<boolean>;
};

export function createBridge(host: BridgeHost): Bridge {
  const running = new Map<Page, Map<number, AbortController>>();
  let calls = 0;
  let known: { engine: EngineNow; list: Projects } | null = null;
  /** The main address stays with one project for as long as the page is there. */
  const first = new WeakMap<Page, string>();
  let asking = false;

  const engineNow = (): EngineNow => {
    if (!host.isOpen()) throw new Failed('locked');
    const engine = host.engine();
    if (!engine) throw new Failed('offline');
    if (engine.contract !== undefined || engine.version !== host.version)
      throw new Failed('other_version');
    return engine;
  };

  const readList = async (engine: EngineNow, signal: AbortSignal) => {
    const answer = await send(
      engine,
      { method: 'GET', path: '/api/workspaces' },
      null,
      { sends: 1_024, takes: LIST_BYTES },
      signal
    );
    const list = shaped(() => projects(answer));
    known = { engine, list };
    return list;
  };

  const named = (list: Projects, project: string) =>
    list.workspaces
      .flatMap((library) => library.projects)
      .find(({ id }) => id === project);

  /** Only a project that the engine names itself, never one that a page names. */
  const projectOf = async (
    page: Page,
    engine: EngineNow,
    signal: AbortSignal
  ) => {
    const wanted = page.project ?? first.get(page) ?? null;
    const find = (list: Projects) =>
      named(list, wanted ?? list.opens ?? list.root);
    const old = known?.engine === engine ? known.list : null;
    const found =
      (old && find(old)) ?? find(await readList(engine, signal)) ?? null;
    if (!found) throw new Failed('workspace_deleted', 410);
    if (page.project === null) first.set(page, found.id);
    return found;
  };

  const run = async (
    page: Page,
    row: Row,
    given: unknown,
    signal: AbortSignal,
    sent: () => void
  ): Promise<unknown> => {
    const engine = engineNow();
    const stillThere = () => {
      signal.throwIfAborted();
      if (!page.isCurrent()) throw new Failed('cancelled');
      if (engineNow() !== engine) throw new Failed('offline');
    };
    if (host.samples && !row.samples) throw new Failed('not_with_samples');
    const project = await projectOf(page, engine, signal).catch((error) => {
      // The list has to open also when no project is left.
      if (row.everywhere) return null;
      throw error;
    });
    const id = project?.id ?? '';
    let values: ReturnType<Row['values']>;
    let request: Request;
    try {
      values = row.values(given, id);
      request = row.request(values);
    } catch {
      throw new Failed('invalid_request');
    }
    stillThere();
    if (project && row.letsOut?.(values)) {
      if (asking) throw new Failed('busy');
      asking = true;
      try {
        if (!(await host.mayLetOut(project.name)))
          throw new Failed('cancelled');
      } finally {
        asking = false;
      }
      stillThere();
    }
    if (row.changes && !(await host.maySend())) throw new Failed('unprotected');
    stillThere();
    const answer = await send(
      engine,
      request,
      row.everywhere ? null : id,
      row,
      // The time for a question to the person doesn't count.
      AbortSignal.any([signal, AbortSignal.timeout(LIMIT_MS)]),
      { sent }
    );
    stillThere();
    const value = shaped(() => row.answer(answer, id));
    if (row === TABLE.get('projects'))
      known = { engine, list: value as Projects };
    return value;
  };

  const failure = (error: unknown, signal: AbortSignal): Failed => {
    if (signal.aborted) return new Failed('cancelled');
    if (error instanceof Failed) return error;
    if (error instanceof WrongValue) return new Failed('invalid_request');
    if (error instanceof Error && error.name === 'TimeoutError')
      return new Failed('timeout');
    return new Failed('offline');
  };

  return {
    async call(page, number, name, values) {
      const refuse = (code: string): Answer => ({ ok: false, status: 0, code });
      if (!page.isCurrent()) return refuse('cancelled');
      if (typeof number !== 'number' || !Number.isSafeInteger(number))
        return refuse('invalid_request');
      const mine = running.get(page) ?? new Map<number, AbortController>();
      if (mine.has(number)) return refuse('invalid_request');
      // The engine is not asked: that would look for every model there is.
      const isMeta = name === 'meta';
      const row = typeof name === 'string' ? TABLE.get(name) : undefined;
      if (!row && !isMeta) return refuse('invalid_request');
      if (calls >= CALLS) return refuse('busy');
      const stopped = new AbortController();
      const { signal } = stopped;
      running.set(page, mine.set(number, stopped));
      calls += 1;
      let wasSent = false;
      try {
        if (!row) {
          engineNow();
          return {
            ok: true,
            value: { version: host.version, features: [], providers: [] },
          };
        }
        const value = await run(page, row, values, signal, () => {
          wasSent = true;
        });
        return { ok: true, value };
      } catch (error) {
        // It may be done or not, and only reading again can tell.
        if (row?.changes && wasSent && !(error instanceof Declined))
          return refuse('unknown');
        const { message, status } = failure(error, signal);
        return { ok: false, status, code: message };
      } finally {
        calls -= 1;
        mine.delete(number);
        if (!mine.size) running.delete(page);
      }
    },
    stop(page, number) {
      if (typeof number === 'number') running.get(page)?.get(number)?.abort();
    },
    end(page) {
      for (const stopped of running.get(page)?.values() ?? []) stopped.abort();
    },
    async hasProject(project) {
      try {
        const engine = engineNow();
        if (known?.engine === engine && named(known.list, project)) return true;
        const signal = AbortSignal.timeout(LIMIT_MS);
        return named(await readList(engine, signal), project) !== undefined;
      } catch {
        return false;
      }
    },
  };
}
