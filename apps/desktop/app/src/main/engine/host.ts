import type { KeptText } from '../chat/kept-text.ts';
import { isLocked } from '../lock/state.ts';
import type { LumenService } from '../lumen/service.ts';
import type { Page } from '../pages/bridge.ts';
import { projects } from '../pages/table.ts';
import { type EngineNow, Failed, LIMIT_MS, send, shaped } from './calls.ts';

/**
 * What the app's own pages for Lumen's data share: records, the graph, memory.
 * The main process finds the project. No page names one or hears of another.
 */
export type EngineHost = {
  /** Null while the engine doesn't run. */
  engine(): EngineNow | null;
  /** Starts it if the app is open. False: it doesn't run. */
  start(current?: () => boolean): Promise<boolean>;
  /**
   * The one project of this page, checked against the engine's own list. Throws
   * `workspace_deleted` if it isn't there, and never gives another one instead.
   */
  project(page: Page, engine: EngineNow): Promise<string>;
  /** False while the app is locked. */
  isOpen(): boolean;
  /**
   * Called when a call begins. What it gives says whether the same account is
   * still there. The page itself stays when somebody else signs in.
   */
  turn(): () => boolean;
  /** Asked again right before anything is changed. */
  maySend(): Promise<boolean>;
};

const KB = 1_024;

export function createEngineHost(from: {
  service(): LumenService | null;
  account: Pick<KeptText, 'actor' | 'accounts'>;
}): EngineHost {
  /** The first project that a page found stays its project. */
  const first = new WeakMap<Page, string>();

  const turn = () => {
    const { account } = from;
    const actor = account.actor();
    const { accounts } = account;
    // Nobody can tell who is there while a sign-in changes, so that is a no.
    return () =>
      actor !== undefined &&
      account.actor() === actor &&
      account.accounts === accounts;
  };
  const engine = () => from.service()?.session ?? null;

  return {
    engine,
    turn,
    isOpen: () => !isLocked(),
    start: async (current) =>
      !isLocked() && ((await from.service()?.open(current)) ?? false),
    maySend: async () =>
      !isLocked() && ((await from.service()?.maySend()) ?? false),
    async project(page, asked) {
      const isSame = turn();
      const check = () => {
        if (isLocked()) throw new Failed('locked');
        if (!page.isCurrent() || !isSame()) throw new Failed('cancelled');
        const now = engine();
        if (now?.origin !== asked.origin || now.secret !== asked.secret)
          throw new Failed('offline');
      };
      check();
      const old = first.get(page);
      if (old) return old;
      const answer = await send(
        asked,
        { method: 'GET', path: '/api/workspaces' },
        null,
        { sends: KB, takes: 512 * KB },
        AbortSignal.timeout(LIMIT_MS)
      );
      check();
      const list = shaped(() => projects(answer));
      const wanted = list.opens ?? list.root;
      const isThere = list.workspaces.some((library) =>
        library.projects.some(({ id }) => id === wanted)
      );
      if (!isThere) throw new Failed('workspace_deleted');
      // Two calls may have asked at once. The first answer counts for both.
      const found = first.get(page) ?? wanted;
      first.set(page, found);
      return found;
    },
  };
}
