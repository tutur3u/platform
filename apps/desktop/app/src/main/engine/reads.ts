import { codeFor } from '../chat/engine.ts';
import type { Page } from '../pages/bridge.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import type { Row } from '../pages/table.ts';
import { type EngineNow, Failed, LIMIT_MS, send, shaped } from './calls.ts';

/** What a page that only reads Lumen's data needs of the app. The app finds the project; no page names one. */
export type ReadHost = {
  /** Null while the engine doesn't run. */
  engine(): EngineNow | null;
  /** Starts it without any document of Lumen. */
  start(current?: () => boolean): Promise<boolean>;
  /**
   * The one checked project. It throws `workspace_deleted` once that is gone,
   * and never gives another one.
   */
  project(page: Page, engine: EngineNow): Promise<string>;
  /** False while the app is locked. */
  isOpen(): boolean;
  /** Called when a read begins. What it gives says whether the same account is still there. */
  turn(): () => boolean;
};

export type Read = {
  row: Row;
  /** It is asked when somebody opens the page, so it may start the engine. */
  opens?: true;
};
const CALLS = 16;

/**
 * The calls of one page, each as `part.name`. All of them only read: a row that
 * changes something, or that belongs to no project, is refused at the start.
 */
export function createReads(
  part: string,
  reads: Readonly<Record<string, Read>>,
  host: ReadHost
): OwnTable {
  const found = new Map(
    Object.entries(reads).map(([name, read]) => {
      if (read.row.changes || read.row.everywhere)
        throw new Error(`${part}.${name} may only read one project`);
      return [`${part}.${name}`, read];
    })
  );
  let calls = 0;
  let starting: Promise<unknown> | null = null;

  const engineNow = (): EngineNow => {
    if (!host.isOpen()) throw new Failed('locked');
    const engine = host.engine();
    if (!engine) throw new Failed('offline');
    return engine;
  };
  const callers = new Set<() => boolean>();
  const start = async (current: () => boolean) => {
    if (!host.isOpen() || host.engine()) return;
    callers.add(current);
    starting ??= host
      .start(() => [...callers].some((live) => live()))
      .finally(() => {
        callers.clear();
        starting = null;
      });
    await starting.catch(() => false);
  };

  const read = async (
    { row, opens }: Read,
    given: unknown,
    isCurrent: () => boolean,
    page: Page
  ) => {
    // A wrong value starts nothing and reaches nobody.
    row.values(given, '');
    const isSame = host.turn();
    // A page stays when another account signs in, so both are asked after every wait.
    const stay = () => {
      if (!isCurrent() || !isSame()) throw new Failed('cancelled');
    };
    if (opens || starting) await start(() => isCurrent() && isSame());
    stay();
    const engine = engineNow();
    const still = () => {
      stay();
      const now = engineNow();
      if (now.origin !== engine.origin || now.secret !== engine.secret)
        throw new Failed('offline');
    };
    const project = await host.project(page, engine);
    still();
    const request = row.request(row.values(given, project));
    if (request.method !== 'GET') throw new Failed('invalid_request');
    const signal = AbortSignal.timeout(LIMIT_MS);
    const answer = await send(engine, request, project, row, signal);
    still();
    return shaped(() => row.answer(answer, project));
  };

  return {
    names: [...found.keys()],
    async run(given, value, isCurrent, page) {
      const no = (code: string) => ({ ok: true, value: { code } }) as const;
      const one = found.get(given);
      if (!one) return no('invalid_request');
      if (calls >= CALLS) return no('busy');
      calls += 1;
      try {
        const answer = await read(one, value, isCurrent, page);
        return { ok: true, value: { value: answer } };
      } catch (error) {
        return no(codeFor(error));
      } finally {
        calls -= 1;
      }
    },
  };
}
