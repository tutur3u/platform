import type { OwnAnswer } from '../../shared/own-calls.ts';
import { type AppActions, createCalls } from '../this-mac/calls.ts';
import { taskTable } from '../this-mac/task-table.ts';
import type { ThisMac } from '../this-mac/this-mac.ts';
import type { Page } from './bridge.ts';
import { wayFor } from './reported.ts';

/** Far more than anybody clicks or types, but an end to a script gone wild. */
const RATE = { calls: 300, within: 10_000 };
const FAILED: OwnAnswer = { ok: false, why: 'failed' };
const UNKNOWN: OwnAnswer = { ok: false, why: 'unknown' };

/**
 * What one part of the app offers to the pages. Each part has a table of its
 * own; a new name needs a security review. It checks every value it gets.
 */
export type OwnTable = {
  names: readonly string[];
  /** Those of them that do nothing without a click or a key just before. */
  afterClick?: readonly string[];
  /** These need no click, but Settings has to be in front. */
  foregroundSettings?: readonly string[];
  /**
   * Those that open a window of the system or ask the person something. Only
   * one of them runs at a time, whichever part of the app it belongs to.
   */
  asks?: readonly string[];
  /**
   * Those that end once the person leaves the place in the page, or the app
   * locks, even if it is open again by then.
   */
  inPlace?: readonly string[];
  run(
    name: string,
    value: unknown,
    /**
     * False once the page is gone or the app is locked. Ask again after every
     * wait, before anything is written.
     */
    isCurrent: () => boolean,
    /** The loaded page that asks. After loading again it is another one. */
    page: Page,
    /** Only the page heard the press. Then a yes from before doesn't count. */
    isReported?: boolean
  ): OwnAnswer | Promise<OwnAnswer>;
};

/** The page that asks. */
export type Asking = {
  /** Uses up the click. */
  wasClicked(): boolean;
  /**
   * Uses up a press that only the page heard (`presses.ts`). Gives whether the
   * person is still at the same place, or null without such a press.
   */
  wasReported?(): (() => boolean) | null;
  /** Settings lies over the page, so nobody can have clicked there. */
  isBehind?(): boolean;
  /** Each view has a rate of its own. */
  view?: string;
  page: Page;
  /** False once the page is at another place, or was locked since the call began. */
  isInPlace?(): boolean;
};

/** Calls that ask the person something, or work on what they chose there. */
let asked = 0;
export const isAsked = (): boolean => asked > 0;

export type OwnCalls = (
  name: unknown,
  value: unknown,
  asking: Asking
) => Promise<OwnAnswer>;

export function createOwnCalls(
  tables: readonly OwnTable[],
  /** False while the app is locked. Then nothing is answered. */
  isOpen: () => boolean,
  clock = Date.now,
  /** Names the call in a box of the app. True only after a yes. */
  askFirst: (name: string, value: unknown) => Promise<boolean> = async () =>
    false
): OwnCalls {
  const all = new Map<string, OwnTable>();
  for (const table of tables)
    for (const name of table.names) {
      if (all.has(name)) throw new Error(`Two tables have the call ${name}`);
      all.set(name, table);
    }
  const rates = new Map<string, number[]>();
  let isAsking = false;
  /** The box before a reported press. An answer that is awaited is none. */
  let isBoxOpen = false;
  return async (name, value, asking) => {
    const { wasClicked, wasReported, isBehind, view = '', page } = asking;
    const now = clock();
    const recent = (rates.get(view) ?? []).filter(
      (at) => now - at < RATE.within
    );
    rates.set(view, recent);
    if (recent.length >= RATE.calls || !isOpen()) return FAILED;
    recent.push(now);
    const table = typeof name === 'string' ? all.get(name) : undefined;
    if (!table || typeof name !== 'string') return FAILED;
    const asks = table.asks?.includes(name) ?? false;
    const isClick = table.afterClick?.includes(name) ?? false;
    if ((asks || isClick) && isBehind?.()) return FAILED;
    let isReported = false;
    if (isClick && !wasClicked()) {
      const isStill = wasReported?.() ?? null;
      const way = wayFor(name);
      if (!isStill || !way || isBoxOpen) {
        // The name is one of ours. What the page sent with it stays out of the log.
        console.warn('[pages] Refused without a click:', name);
        return FAILED;
      }
      isReported = true;
      if (way === 'ask') {
        if (isAsking) return FAILED;
        isAsking = isBoxOpen = true;
        const isYes = await askFirst(name, value).catch(() => false);
        isAsking = isBoxOpen = false;
        if (!isYes || !isStill() || !isOpen() || !page.isCurrent())
          return FAILED;
      }
    }
    if (asks && isAsking) return FAILED;
    const foreground = table.foregroundSettings?.includes(name);
    const endsThere = table.inPlace?.includes(name) ?? false;
    const isCurrent = () =>
      isOpen() &&
      page.isCurrent() &&
      (!foreground || (view === 'settings' && isBehind?.() === false)) &&
      (!endsThere || (asking.isInPlace?.() ?? true));
    if (foreground && !isCurrent()) return FAILED;
    if (asks) {
      isAsking = true;
      asked += 1;
    }
    try {
      const answer = await table.run(name, value, isCurrent, page, isReported);
      if (isCurrent()) return answer;
      // The page is gone or the app locked, so it learns nothing of the answer.
      // But it must not take something that is done for something that failed.
      const isUnclear = answer.ok || answer.why === 'unknown';
      return isUnclear ? UNKNOWN : FAILED;
    } catch {
      // The error could name a file or hold a text of the person.
      console.warn('[pages] A call failed');
      return FAILED;
    } finally {
      if (asks) {
        isAsking = false;
        asked -= 1;
      }
    }
  };
}

/**
 * The store of this Mac. What moves the planner's own screens is left out, and
 * so are `search` and `trash`: they answer with entries of every app, and a page
 * of one app must not see those of another. `find` names one kind.
 */
const STORE_CALLS = [
  ...['lists', 'counts', 'tasks', 'events'],
  ...['subtasks', 'openBelow', 'finishAll', 'openAgain', 'hasSubtasks'],
  ...['tasksFor', 'putBelow'],
  ...['read', 'add', 'change', 'done', 'remove', 'bringBack'],
  ...['notes', 'contacts', 'docs', 'sheets', 'presentations', 'boards'],
  ...['forms', 'cmsCollections', 'cmsEntries'],
  ...['find', 'findContacts'],
  ...['changeSeen', 'versions', 'readVersion', 'useVersion'],
];

export function storeTable(mac: ThisMac): OwnTable {
  const refuse = () => {
    throw new Error('Not for these pages');
  };
  const none: AppActions = {
    state: refuse,
    show: refuse,
    signIn: refuse,
    restart: refuse,
    copyText: refuse,
    closeNote: refuse,
  };
  const call = createCalls(mac, none);
  return {
    names: STORE_CALLS,
    run: (name, value, isCurrent) => call(name, value, isCurrent),
  };
}

/** Everything that the pages reach in the planner. */
export const storeTables = (mac: ThisMac, isSignedIn: () => boolean) => [
  storeTable(mac),
  taskTable(mac, isSignedIn),
];

/** Starts the sign-in. The page gives no address with it. */
export const signInTable = (signIn: () => void): OwnTable => ({
  names: ['signIn'],
  afterClick: ['signIn'],
  run() {
    signIn();
    return { ok: true, value: null };
  },
});
