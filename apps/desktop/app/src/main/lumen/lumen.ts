import { join } from 'node:path';
import type { WebContentsView } from 'electron';
import type { Takeover } from '../takeover/takeover.ts';
import {
  DATABASE_MISSING,
  type Engine,
  endLeftOver,
  startEngine,
  throwAway,
} from './engine.ts';
import {
  type Failure,
  isSamplesOnly,
  type Language,
  messagePage,
  question,
} from './text.ts';
import { createLumenView, forgetChoices, type LumenView } from './view.ts';

export type LumenState = 'closed' | 'starting' | 'open' | 'closing' | 'failed';
export type Question = { message: string; detail: string; buttons: string[] };

/** What the window gives to Lumen. */
export type LumenHost = {
  /** Lumen's folder of this app, inside its own data folder. */
  folder: string;
  /** The engine's program, outside the archive. */
  engine: string;
  language: Language;
  /** Only the packaged app reaches the person's keychain. */
  keychain: boolean;
  /** Null if Lumen may keep data. Any other answer leaves only samples. */
  refused(): Promise<string | null>;
  /** Opens a link in the person's browser. The window checks the address. */
  openLink(url: string): void;
  /** Shows a question over the window. The answer is the button's number. */
  ask(question: Question): Promise<number>;
  /** The same, but nothing goes on before the answer. */
  askNow(question: Question): number;
  /** State or `busy` changed. */
  changed(): void;
  /** Brings the data of the separate Lumen here. Null where that isn't meant. */
  takeover?: Takeover | null;
};

export type Lumen = {
  /** Null before the first open() and after close(). */
  readonly view: WebContentsView | null;
  readonly state: LumenState;
  /** A short fixed code, never a path, a link or a text by the person. */
  readonly error: Failure | null;
  /** An answer or an import is running. */
  readonly busy: boolean;
  /** Never throws; a failure is a state. Calling it twice is harmless. */
  open(): Promise<void>;
  /** False: the person wants to stay. */
  mayClose(): Promise<boolean>;
  /** Resolves when nothing of the engine is left. */
  close(): Promise<void>;
  focus(): void;
  setColour(colour: string): void;
};

/** Lumen's page says these two itself. */
const WORKING = `(async () => Boolean(await window.lumenOccupied?.()))()`;
/** Some fields only warn when the page is about to be left. */
const TYPED = `(() => { const leave = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(leave); return leave.defaultPrevented || Boolean(window.lumenUnsaved?.()); })()`;
const LOOK_MS = 3_000;
/** How the app was started can't change, but its files on the disk can. */
const CHECKED_FOR_MS = 10 * 60_000;
/** All that a person can do with samples: no own file, record or key. */
const WITH_SAMPLES = new RegExp(
  `^/api/(?:${[
    'samples/download',
    'samples/[^/]+/(?:load|stop)',
    'preferences',
    'mind/settings',
    'guide/setup',
    'workspaces/start',
    'workspaces/[^/]+/look',
    'chat',
    'chat/[^/]+',
    'chat/[^/]+/(?:send|stop|draft|title|seen|copy)',
    'chat/[^/]+/turns/[^/]+/shown',
  ].join('|')})$`
);

export function createLumen(host: LumenHost): Lumen {
  let state: LumenState = 'closed';
  let error: Failure | null = null;
  let busy = false;
  let colour = '#ffffff';
  let shown: LumenView | null = null;
  let engine: Engine | null = null;
  let opening: Promise<void> | null = null;
  /** Lumen's own page is loading, so the page of the app is over. */
  let arriving = false;
  let closing: Promise<void> | null = null;
  /** An engine that is stopping, or what samples leave in memory. */
  let ending: Promise<unknown> = Promise.resolve();
  let look: NodeJS.Timeout | null = null;
  let check: { at: number; answer: Promise<string | null> } | null = null;
  /** The copy of the separate Lumen's data that is being made. */
  let copying: AbortController | null = null;
  /** The same from the first look on, so that closing Lumen ends it too. */
  let bringing: AbortController | null = null;
  /** Inside Lumen's folder, so nothing of it is ever anywhere else. */
  const passingFolder = join(host.folder, 'samples-only');
  /** The person has read what an empty start here means for that data. */
  let mayStartEmpty = false;
  const isApart = () => !mayStartEmpty && host.takeover?.isLeft === true;

  /** Why Lumen may keep no data now. Null only after a clear yes. */
  const reason = async (age = -1): Promise<string | null> => {
    if (!check || Date.now() - check.at > age)
      check = {
        at: Date.now(),
        answer: host.refused().catch(() => 'unknown'),
      };
    const why = await check.answer;
    if (why !== null) check = null;
    return why;
  };
  const failureOf = (why: string): Failure =>
    why === 'source' ? 'unprotected' : 'refused';
  const refusal = async (): Promise<Failure | null> => {
    const why = await reason();
    return why === null ? null : failureOf(why);
  };

  /** Nothing starts, and Lumen is not closed, before this is done. */
  const finish = (work: Promise<void> | undefined) => {
    ending = Promise.allSettled([ending, work]);
  };

  const showMessage = () =>
    shown?.showMessage(
      messagePage(host.language, error, colour, copying !== null)
    );

  const become = (next: LumenState, why: Failure | null = null) => {
    arriving = false;
    state = next;
    error = why;
    if (next !== 'open') {
      busy = false;
      if (look) clearInterval(look);
      look = null;
    }
    if (next === 'starting' || next === 'failed') showMessage();
    host.changed();
  };

  const fail = (why: Failure) => {
    if (state !== 'starting' && state !== 'open') return;
    const last = engine;
    engine = null;
    bringing?.abort();
    const { takeover } = host;
    if (!takeover?.isPlaced) {
      become('failed', why);
      return finish(last?.stop());
    }
    // Lumen did not open with the copy, so what was there before comes back.
    become('failed', 'copy-failed');
    finish(Promise.resolve(last?.stop()).then(() => takeover.recover()));
  };

  /**
   * The page is about to hand something over, perhaps a file or a key. It may
   * also hold text that is not saved. After the yes at the start only the app's
   * files can still change. Any other answer means that a busy computer gave
   * none in time, so Lumen goes on and the next change asks again.
   */
  const maySend = async () => {
    const why = await reason(CHECKED_FOR_MS);
    if (why !== 'signature') return true;
    fail(failureOf(why));
    return false;
  };

  const watch = () => {
    look = setInterval(async () => {
      const said = await shown?.ask(WORKING);
      // A page that can't answer may be working, so an update has to wait.
      const next = said !== false;
      if (state !== 'open' || next === busy) return;
      busy = next;
      host.changed();
    }, LOOK_MS);
    look.unref();
  };

  /** False: Lumen doesn't open now. */
  const takeOver = async (takeover: Takeover): Promise<boolean> => {
    const mine = new AbortController();
    bringing = mine;
    endLeftOver(join(host.folder, 'data'), host.engine);
    const why = await takeover
      .prepare(mine.signal, () => {
        if (state !== 'starting') return mine.abort();
        copying = mine;
        showMessage();
      })
      .catch(() => 'failed' as const);
    copying = null;
    bringing = null;
    if (state !== 'starting') return false;
    if (why) become('failed', `copy-${why}`);
    else showMessage();
    return why === null;
  };

  const start = async (passing: boolean, before: Promise<void> | null) => {
    if (shown?.passing !== passing) {
      finish(shown?.close());
      shown = createLumenView({
        colour,
        passing,
        maySend: passing ? (path) => WITH_SAMPLES.test(path) : maySend,
        leaves: () => {
          const asked = question(host.language, true, false);
          return passing || !asked || host.askNow(asked) === 1;
        },
        openLink: host.openLink,
        again() {
          if (copying) return copying.abort();
          if (error === 'apart') mayStartEmpty = true;
          void begin(isSamplesOnly(error));
        },
        lost: () => fail('page'),
      });
    }
    const page = shown;
    become('starting');
    // The engine before this one closes its database, or its folder goes.
    await before;
    await ending;
    if (state !== 'starting') return;
    const refused = passing ? null : await refusal();
    if (state !== 'starting') return;
    if (refused) return become('failed', refused);
    if (!passing && host.takeover && !(await takeOver(host.takeover))) return;
    if (!passing && isApart()) return become('failed', 'apart');
    // Before the copy counts as opened, so after a stop both are done again.
    const isClear =
      passing || !host.takeover?.isPlaced || (await forgetChoices());
    if (state !== 'starting') return;
    if (!isClear) return fail('copy-failed');
    let mine: Engine;
    try {
      // Left behind if the app was killed. Own files don't have to wait for it.
      if (!passing) await throwAway(passingFolder, host.engine).catch(() => {});
      mine = await startEngine({
        folder: passing ? passingFolder : host.folder,
        program: host.engine,
        keychain: host.keychain && !passing,
        passing,
      });
    } catch {
      return fail('not-started');
    }
    // Somebody closed Lumen before there was anything to stop.
    if (state !== 'starting') return mine.stop();
    engine = mine;
    void mine.gone.then((code) => {
      if (engine !== mine) return;
      if (code === DATABASE_MISSING) return fail('no-database');
      fail(state === 'starting' ? 'not-started' : 'stopped');
    });
    const session = await mine.ready.catch(() => null);
    // A failed start ends the engine, and only its end says why.
    if (!session) await mine.gone;
    if (engine !== mine) return;
    if (!session) return fail('not-started');
    const late = passing ? null : await refusal();
    if (engine !== mine) return;
    if (late) return fail(late);
    let news: Question | null = null;
    try {
      if (!passing) news = host.takeover?.opened() ?? null;
    } catch {
      return fail('copy-failed');
    }
    arriving = true;
    const isThere = await page.showLumen(session);
    if (engine !== mine) return;
    if (!isThere) return fail('page');
    become('open');
    watch();
    if (!news) return;
    // Lumen is open, so closing it doesn't wait for this answer. If Lumen or
    // the app closes first, it is said again next time.
    void host.ask(news).then(
      () => {
        if (engine === mine) host.takeover?.told();
      },
      () => console.warn('[lumen] The result of a copy could not be shown')
    );
  };

  const begin = async (passing: boolean) => {
    await closing;
    if (state === 'open') return;
    // A start that has failed may still be on its way out.
    if (opening && state !== 'failed') return opening;
    const mine: Promise<void> = start(passing, opening).finally(() => {
      if (opening === mine) opening = null;
    });
    opening = mine;
    return mine;
  };

  return {
    get view() {
      return shown?.view ?? null;
    },
    get state() {
      return state;
    },
    get error() {
      return error;
    },
    get busy() {
      return busy;
    },
    open: () => begin(false),
    async mayClose() {
      // Samples are thrown away in any case, and the first page says so.
      if (state !== 'open' || !shown || shown.passing) return true;
      const [typed, working] = await Promise.all([
        shown.ask(TYPED),
        shown.ask(WORKING),
      ]);
      const asked = question(
        host.language,
        typed === true,
        // Without an answer, what the page said last counts.
        typeof working === 'boolean' ? working : busy
      );
      return asked === null || (await host.ask(asked)) === 1;
    },
    close() {
      closing ??= (async () => {
        if (state === 'closed') return;
        const last = engine;
        engine = null;
        bringing?.abort();
        become('closing');
        finish(shown?.close());
        shown = null;
        finish(last?.stop());
        // A start that was under way ends its own engine.
        await opening?.catch(() => {});
        await ending;
        // A copy that was closed before it opened is made again next time.
        try {
          if (host.takeover?.isPlaced) host.takeover.recover();
        } catch {
          // The note is still there, so the next opening does it.
          console.warn('[lumen] A copy could not be set aside');
        }
        become('closed');
      })().finally(() => {
        closing = null;
      });
      return closing;
    },
    focus() {
      const contents = shown?.view.webContents;
      if (contents && !contents.isDestroyed()) contents.focus();
    },
    setColour(next) {
      colour = next;
      shown?.view.setBackgroundColor(next);
      if ((state === 'starting' && !arriving) || state === 'failed')
        showMessage();
    },
  };
}
