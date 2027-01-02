import {
  Declined,
  type EngineNow,
  Failed,
  LIMIT_MS,
  type Request,
  send,
} from '../engine/calls.ts';
import { compatible } from '../engine/contract.ts';
import type { Page } from '../pages/bridge.ts';

/** What every part of Settings needs to speak with Lumen about models. */
export type LumenHost = {
  /** The running engine, or null. A restart makes a new one. */
  engine(): EngineNow | null;
  /** The one library that the app shows. Throws `Failed` when it is gone. */
  project(page: Page, engine: EngineNow): Promise<string>;
  /** Whether the app's own files are still what they were. */
  maySend(): boolean | Promise<boolean>;
  /** Tells the pages that something changed, and not what. */
  changed(): void;
};

const KB = 1_024;

/**
 * Errors of the engine itself that still say for sure what is in the way. Any
 * other one leaves open whether something was done.
 */
const CLEAR: ReadonlySet<string> = new Set([
  ...['key_not_saved', 'keychain_unavailable', 'keychain_off'],
  ...['key_file_busy', 'key_change_running', 'key_unavailable'],
]);

/** Speaks with one engine about one library, for as long as both stay the same. */
export async function openLumen(
  host: LumenHost,
  /** A page keeps its library, so nothing goes to another one meanwhile. */
  projects: WeakMap<Page, string>,
  page: Page,
  isCurrent: () => boolean
) {
  if (!isCurrent()) throw new Failed('cancelled');
  const engine = host.engine();
  if (!engine) throw new Failed('offline');
  if (!compatible(engine.contract)) throw new Failed('other_version');
  const still = () => {
    if (!isCurrent()) throw new Failed('cancelled');
    const now = host.engine();
    if (now !== engine || !compatible(now.contract))
      throw new Failed('offline');
  };
  const project = projects.get(page) ?? (await host.project(page, engine));
  still();
  projects.set(page, project);

  const ask = async (request: Request, takes = 64 * KB, ms = LIMIT_MS) => {
    const answer = await send(
      engine,
      request,
      project,
      { sends: 4 * KB, takes },
      AbortSignal.timeout(ms)
    ).catch((error: unknown) => {
      throw error instanceof Failed ? error : new Failed('offline');
    });
    still();
    return answer;
  };
  const get = (path: string, takes = 1_024 * KB) =>
    ask({ method: 'GET', path }, takes);
  /**
   * After it was sent, only the engine's own no says that nothing changed. In
   * any other case every page looks again.
   */
  const sent = async <Value>(
    request: Request,
    check: (answer: unknown) => Value
  ): Promise<Value> => {
    try {
      const made = check(await ask(request));
      host.changed();
      return made;
    } catch (error) {
      if (error instanceof Declined) throw error;
      host.changed();
      const isClear = error instanceof Failed && CLEAR.has(error.message);
      throw isClear ? error : new Failed('unknown');
    }
  };
  const change = async <Value>(
    request: Request,
    check: (answer: unknown) => Value
  ): Promise<Value> => {
    if (!(await host.maySend())) throw new Failed('failed');
    still();
    return sent(request, check);
  };
  return { engine, project, still, ask, get, sent, change };
}
