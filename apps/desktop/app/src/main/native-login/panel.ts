import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  type BaseWindow,
  type Session,
  type View,
  WebContentsView,
  session,
} from 'electron';
import { giveFont } from '../bar-font.ts';
import { openInSystemBrowser } from '../computer.ts';
import { APP_ORIGIN } from '../config.ts';
import { isLocked, onLockNews } from '../lock/state.ts';
import { filterRequests, gateFetch, leaves } from '../offline/gate.ts';
import { loginLook, onColours, ownColour } from '../theme/theme.ts';
import { type Answer, loginAttempt } from './attempt.ts';
import { type Card, checkHuman, type Place } from './check.ts';

/** Nobody leaves a half-finished sign-in open for longer. */
const LIFETIME_MS = 10 * 60_000;
const REFUSED: Answer = { step: 'refused' };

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
  type Try = { store: Session; attempt: ReturnType<typeof loginAttempt> };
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

  const begin = () => {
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

  const answerTo = async (action: unknown, given: unknown): Promise<Answer> => {
    if (action === 'primary') {
      discard();
      tries = begin();
    }
    const now = tries;
    if (!now) return REFUSED;
    const answer = await now.attempt.submit(action, given);
    // Cancelled, locked or another try since: nothing of it counts any more.
    if (!isHere() || tries !== now) return REFUSED;
    if (answer.step === 'complete') {
      // From here on it may belong to the account, so closing doesn't end it.
      tries = null;
      const isTaken = await destination
        .accept(now.store, signal)
        .catch(() => false);
      if (isTaken) {
        void now.store.clearStorageData().catch(() => {});
        close();
        return answer;
      }
      void end(now);
      return { step: 'unavailable' };
    }
    if (action === 'primary' && answer.step !== 'factor') discard();
    if (answer.step === 'again') discard();
    return answer;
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
  page.ipc.on('native-login:website', (event) => {
    if (!isAsked(event)) return;
    close();
    destination.website();
  });
  page.ipc.handle(
    'native-login:submit',
    async (event, action: unknown, given: unknown): Promise<Answer> => {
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
