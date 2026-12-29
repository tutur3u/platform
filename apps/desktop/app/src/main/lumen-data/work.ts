import type { Language } from '../../page/dates.ts';
import { codeFor } from '../chat/engine.ts';
import {
  Declined,
  type EngineNow,
  Failed,
  LIMIT_MS,
  open,
  type Request,
  send,
  shaped,
} from '../engine/calls.ts';
import type { EngineHost } from '../engine/host.ts';
import { lockTurn } from '../lock/state.ts';
import { projectsOf } from '../lumen-settings/values.ts';
import type { Page } from '../pages/bridge.ts';

/** A question over the window. The first button is yes, and Escape says no. */
export type Question = {
  message: string;
  detail: string;
  buttons: [string, string];
};

/** What the calls that change or hand out a project need of the app. */
export type DataHost = EngineHost & {
  /** False for no, for Escape, without a window, and once the app locks. */
  ask(question: Question): Promise<boolean>;
  /** The window of the system for a place. Null: the person closed it. */
  choose(name: string, extensions: string[]): Promise<string | null>;
  /** The same for files to open. Null: the person closed it. */
  open(extensions: string[]): Promise<string[] | null>;
  /** Says something that needs no answer. */
  tell(said: { message: string; detail: string }): Promise<void>;
  /** How much the person can still write there. Null if the disk doesn’t say. */
  free(folder: string): Promise<number | null>;
  /** Where the app keeps its own files. */
  readonly folder: string;
  /** Read for each question, so it is the one of now. */
  readonly language: Language;
};

/** Each was compared with these requests by hand. So is the next one. */
const VERSIONS: readonly string[] = ['0.7.0'];
const KB = 1_024;
/** The engine gathers all records before the first part comes. */
const FIRST_PART_MS = 5 * 60_000;
const NEXT_PART_MS = 60_000;

export type Limits = { sends?: number; takes: number; within?: number };

/**
 * One call of a page about the one project that main found for it. After every
 * wait the page, the account, the lock and the engine have to be what they were.
 */
export type Work = {
  project: { id: string; name: string };
  /** Throws once anything isn't what it was when the call began. */
  still(): void;
  get(path: string, limits: Limits): Promise<unknown>;
  /**
   * Hands on a long answer as it comes. It ends when nothing more has come for a
   * while, so a large one may take its time.
   */
  read(path: string, take: (part: Uint8Array) => Promise<void>): Promise<void>;
  /**
   * Asks the app once more whether it may, and sends it once. `ready` looks right
   * before that whether what the person agreed to still holds, and throws if not.
   */
  change(
    request: Request,
    limits: Limits,
    ready?: () => Promise<void>
  ): Promise<unknown>;
};

/** Runs one call. A page gets its value or a short code, and never a path. */
export async function work<Value>(
  host: DataHost,
  page: Page,
  isCurrent: () => boolean,
  run: (now: Work) => Promise<Value>
): Promise<{ value: Value } | { code: string }> {
  /** Something was changed, or nobody knows whether it was. */
  let isChanged = false;
  try {
    const turn = lockTurn();
    const isSame = host.turn();
    const stay = () => {
      if (!host.isOpen() || lockTurn() !== turn) throw new Failed('cancelled');
      if (!isSame() || !isCurrent() || !page.isCurrent())
        throw new Failed('cancelled');
    };
    stay();
    if (!host.engine()) {
      // Nobody waits for it any more once the page or the account is gone.
      await host.start(() => {
        try {
          stay();
          return true;
        } catch {
          return false;
        }
      });
    }
    stay();
    const engine = host.engine();
    if (!engine) throw new Failed('offline');
    if (!VERSIONS.includes(engine.version)) throw new Failed('other_version');
    const still = () => {
      stay();
      if (!isSameEngine(host.engine(), engine)) throw new Failed('offline');
    };
    const id = await host.project(page, engine);
    still();
    const ask = async (
      request: Request,
      { sends = 4 * KB, takes, within = LIMIT_MS }: Limits,
      project: string | null = id
    ) => {
      still();
      const signal = AbortSignal.timeout(within);
      try {
        return await send(engine, request, project, { sends, takes }, signal, {
          declinesTooLarge: true,
          sent: () => {
            isChanged ||= request.method !== 'GET';
          },
        });
      } finally {
        // Also after a no: another account may be there by now.
        still();
      }
    };
    const list = await ask(
      { method: 'GET', path: '/api/workspaces' },
      { takes: 512 * KB },
      null
    );
    const project = shaped(() => projectsOf(list).workspaces)
      .flatMap(({ projects }) => projects)
      .find((one) => one.id === id);
    if (!project) throw new Failed('workspace_deleted');
    const value = await run({
      project: { id, name: project.name },
      still,
      get: (path, limits) => ask({ method: 'GET', path }, limits),
      async read(path, take) {
        still();
        const late = new AbortController();
        let timer: NodeJS.Timeout | undefined;
        const wait = (ms: number) => {
          timer = setTimeout(
            () => late.abort(new DOMException('', 'TimeoutError')),
            ms
          );
        };
        try {
          wait(FIRST_PART_MS);
          const request = { method: 'GET', path } as const;
          const { signal } = late;
          const answer = await open(engine, request, id, 4 * KB, signal);
          for await (const part of answer.body ?? []) {
            // How long the disk takes doesn’t count.
            clearTimeout(timer);
            still();
            await take(part);
            still();
            wait(NEXT_PART_MS);
          }
        } finally {
          clearTimeout(timer);
          late.abort();
          still();
        }
      },
      async change(request, limits, ready) {
        if (!(await host.maySend())) throw new Failed('unprotected');
        await ready?.();
        const before = isChanged;
        try {
          return await ask(request, limits);
        } catch (error) {
          // The engine's own no to this one says that it changed nothing.
          if (error instanceof Declined) isChanged = before;
          throw error;
        }
      },
    });
    return { value };
  } catch (error) {
    return { code: isChanged ? 'unknown' : codeFor(error) };
  }
}

const isSameEngine = (now: EngineNow | null, before: EngineNow) =>
  now?.origin === before.origin &&
  now.secret === before.secret &&
  now.version === before.version;
