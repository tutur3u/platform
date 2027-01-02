import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  type BaseWindow,
  type Session,
  type View,
  WebContentsView,
  app,
  session,
} from 'electron';
import { giveFont } from '../bar-font.ts';
import { openInSystemBrowser } from '../computer.ts';
import { APP_ORIGIN } from '../config.ts';
import { isLocked, onLockNews } from '../lock/state.ts';
import { filterRequests, gateFetch, leaves } from '../offline/gate.ts';
import { loginLook, onColours, ownColour } from '../theme/theme.ts';
import { isKeyringSafe } from './keyring.ts';
import { type Answer, loginAttempt } from './attempt.ts';
import { beginInBrowser, type Way } from './browser.ts';
import { type Card, checkHuman, type Place } from './check.ts';
import { accountOf } from './handover.ts';

/** Nobody leaves a half-finished sign-in open for longer. */
const LIFETIME_MS = 10 * 60_000;
/** What the form is told. `ended`: what went on in the browser is over. */
type Told =
  | Exclude<Answer, { step: 'started' }>
  | { step: 'ended' }
  | { step: 'waiting'; number: string }
  | { step: 'account'; email: string };
const REFUSED: Told = { step: 'refused' };

const isCard = (given: unknown): given is Card =>
  typeof given === 'object' &&
  given !== null &&
  (['x', 'y', 'width', 'height', 'top', 'rem'] as const).every((name) =>
    Number.isFinite((given as Record<string, unknown>)[name])
  );

export type LoginDestination = {
  /** Takes over the finished sign-in, or says no and has changed nothing. */
  accept(finished: Session, signal: AbortSignal): Promise<boolean>;
  /** The sign-in page of our website, for everything that this can't do. */
  website(): void;
};

/**
 * The app's own sign-in, over the whole page. What is typed goes from its page
 * to here and on to the website, and nowhere else. Each try has a store of its
 * own in memory, so the account's store changes only once all steps are done.
 * `url` is the form itself, and the only page that may send anything here.
 */
export function showLogin(
  stage: View,
  window: BaseWindow,
  url: string,
  language: 'en' | 'vi',
  ways: readonly Way[],
  destination: LoginDestination,
  closed: () => void
): { close(): void; focus(): void } {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const panel = new WebContentsView({
    webPreferences: {
      partition: `login-form-${randomUUID()}`,
      preload: fileURLToPath(
        new URL('../../preload/native-login.cjs', import.meta.url)
      ),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      spellcheck: false,
      devTools: false,
    },
  });
  const { webContents: page } = panel;
  let isBusy = false;
  type Try = {
    store: Session;
    attempt: ReturnType<typeof loginAttempt>;
    /** A sign-in that goes on in the browser: its page, and how it ends. */
    browser?: { address: string; close(): void };
    hasFactor?: boolean;
    /** Nothing is left but the person's word that it is them. */
    isDone?: boolean;
  };
  let tries: Try | null = null;

  let card: Card = { x: 0, y: 0, width: 0, height: 0, top: 0, rem: 16 };
  const moved = new Set<() => void>();
  const place: Place = {
    card: () => card,
    onMoved(run) {
      moved.add(run);
      return () => void moved.delete(run);
    },
  };

  const isHere = () =>
    !signal.aborted &&
    !window.isDestroyed() &&
    !page.isDestroyed() &&
    !isLocked() &&
    page.getURL() === url;
  /** A press in the page itself, while the person looks at this window. */
  const isAsked = (event: { senderFrame: unknown }) =>
    isHere() &&
    !isBusy &&
    window.isFocused() &&
    event.senderFrame === page.mainFrame;
  /** Signs out what this try has begun. Whatever comes back, nothing stays. */
  const end = async ({ store, attempt }: Try) => {
    await attempt.end().catch(() => {});
    await store.clearStorageData().catch(() => {});
  };
  const discard = () => {
    const before = tries;
    tries = null;
    before?.browser?.close();
    if (before) void end(before);
  };
  const fit = () => {
    const { width, height } = stage.getBounds();
    panel.setBounds({ x: 0, y: 0, width, height });
  };
  const draw = () => {
    if (page.isDestroyed()) return;
    panel.setBackgroundColor(ownColour());
    page.send('native-login:look', loginLook());
    page.send('native-login:ways', ways);
    if (!isKeyringSafe()) page.send('native-login:unsaved');
  };
  const close = () => {
    if (signal.aborted) return;
    lifetime.abort();
    clearTimeout(expiry);
    for (const stop of stops) stop();
    stage.removeListener('bounds-changed', fit);
    window.removeListener('close', close);
    discard();
    if (!window.isDestroyed()) stage.removeChildView(panel);
    if (!page.isDestroyed()) page.close();
    closed();
  };
  const expiry = setTimeout(close, LIFETIME_MS);
  const stops = [
    onColours(draw),
    onLockNews(() => {
      if (isLocked()) close();
    }),
  ];

  const begin = (): Try => {
    const store = session.fromPartition(`login-attempt-${randomUUID()}`, {
      cache: false,
    });
    const own = `${APP_ORIGIN}/api/`;
    filterRequests(store, ({ url: address }, answer) =>
      answer({ cancel: !address.startsWith(own) })
    );
    const attempt = loginAttempt(
      (address, init) => gateFetch(store, address, init),
      language,
      () => checkHuman(panel, place, language, signal),
      signal
    );
    return { store, attempt };
  };

  /** Hands a finished sign-in over to the account. */
  const keep = async (now: Try): Promise<Told> => {
    // From here on it may belong to the account, so closing doesn't end it.
    tries = null;
    const isTaken = await destination
      .accept(now.store, signal)
      .catch(() => false);
    if (isTaken) {
      void now.store.clearStorageData().catch(() => {});
      close();
      return { step: 'complete' };
    }
    void end(now);
    return { step: 'unavailable' };
  };

  /** What an answer of the website means for this try and for the form. */
  const after = async (now: Try, answer: Answer): Promise<Told> => {
    // Cancelled, locked or another try since: nothing of it counts any more.
    if (!isHere() || tries !== now) return REFUSED;
    const { step } = answer;
    if (step === 'complete' && !now.browser) return keep(now);
    if (step === 'complete') {
      // Somebody else may have signed in over there. So the person sees who
      // it is, and only their word brings it into the app.
      const email = await accountOf(now.store).catch(() => null);
      if (!isHere() || tries !== now) return REFUSED;
      now.isDone = email !== null;
      if (email) return { step: 'account', email };
    }
    const isOver = step === 'again' || step === 'complete';
    if (isOver || (!now.hasFactor && step !== 'factor')) discard();
    if (step === 'factor') now.hasFactor = true;
    if (step === 'started' || (now.browser && (isOver || tries !== now)))
      return { step: 'ended' };
    return answer;
  };

  /** The browser has brought its answer back, and the app goes on with it. */
  const goOn = async (now: Try, given: object | null) => {
    if (!given || !isHere() || tries !== now) return;
    isBusy = true;
    page.send('native-login:answer', { step: 'busy' });
    const told = await now.attempt
      .submit('exchange', given)
      .then((answer) => after(now, answer))
      .catch((): Told => {
        discard();
        return { step: 'ended' };
      })
      .finally(() => (isBusy = false));
    if (!isHere()) return;
    page.send('native-login:answer', told);
    app.focus({ steal: true });
    window.show();
  };

  const inBrowser = async (given: unknown): Promise<Told> => {
    const way = ways.find((one) => one === given);
    if (!way) return REFUSED;
    discard();
    const now = begin();
    tries = now;
    const begun = await beginInBrowser(now.attempt.submit, way, language);
    if (!isHere() || tries !== now) {
      if (begun.step === 'waiting') begun.close();
      return REFUSED;
    }
    if (begun.step !== 'waiting') {
      discard();
      return begun.step === 'refused' ? { step: 'unavailable' } : begun;
    }
    now.browser = begun;
    openInSystemBrowser(begun.address);
    void begun.given.then((answer) => goOn(now, answer));
    return { step: 'waiting', number: begun.number };
  };

  const answerTo = async (action: unknown, given: unknown): Promise<Told> => {
    if (action === 'browser') return inBrowser(given);
    if (action === 'primary') {
      discard();
      tries = begin();
    }
    const now = tries;
    if (!now) return REFUSED;
    if (action === 'keep') return now.isDone ? keep(now) : REFUSED;
    if (action !== 'primary' && action !== 'factor') return REFUSED;
    return after(now, await now.attempt.submit(action, given));
  };

  filterRequests(page.session, ({ url: address }, answer) =>
    answer({ cancel: leaves(address) })
  );
  page.session.setPermissionCheckHandler(() => false);
  page.session.setPermissionRequestHandler((_page, _name, answer) =>
    answer(false)
  );
  page.setWindowOpenHandler(() => ({ action: 'deny' }));
  page.on('will-navigate', (event) => event.preventDefault());
  page.on('will-frame-navigate', (event) => event.preventDefault());
  page.once('render-process-gone', close);
  page.once('destroyed', close);
  page.on('dom-ready', () => {
    void giveFont(page);
    draw();
  });
  page.ipc.on('native-login:card', (event, given: unknown) => {
    if (event.senderFrame !== page.mainFrame || !isCard(given)) return;
    card = given;
    for (const run of [...moved]) run();
  });
  page.ipc.on('native-login:cancel', (event) => {
    // Also in the middle of a step, which then counts for nothing.
    if (isHere() && event.senderFrame === page.mainFrame) close();
  });
  page.ipc.on('native-login:change', (event) => {
    if (isAsked(event)) discard();
  });
  page.ipc.on('native-login:forgot', (event) => {
    if (isAsked(event))
      openInSystemBrowser(`${APP_ORIGIN}/${language}/auth/recovery`);
  });
  page.ipc.on('native-login:reopen', (event) => {
    if (isAsked(event) && tries?.browser)
      openInSystemBrowser(tries.browser.address);
  });
  page.ipc.on('native-login:website', (event) => {
    if (!isAsked(event)) return;
    close();
    destination.website();
  });
  page.ipc.handle(
    'native-login:submit',
    async (event, action: unknown, given: unknown): Promise<Told> => {
      if (!isAsked(event)) return REFUSED;
      isBusy = true;
      try {
        return await answerTo(action, given);
      } catch {
        discard();
        return { step: 'unavailable' };
      } finally {
        isBusy = false;
      }
    }
  );

  stage.addChildView(panel);
  fit();
  stage.on('bounds-changed', fit);
  window.once('close', close);
  const focus = () => {
    if (isHere()) page.focus();
  };
  void page.loadURL(url).then(focus, close);
  return { close, focus };
}
