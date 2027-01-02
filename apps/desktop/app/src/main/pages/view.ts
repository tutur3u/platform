import { fileURLToPath } from 'node:url';
import { WebContentsView } from 'electron';
import { isLocked, lockTurn } from '../lock/state.ts';
import { watchMicrophone } from '../dictation/in-view.ts';
import { onTitleRoom, pagesTitleRoom } from '../side/title-room.ts';
import { keepColours } from '../theme/live-style.ts';
import { isOutsideLink } from '../url-policy.ts';
import {
  type Bridge,
  type BridgeHost,
  createBridge,
  type Page,
} from './bridge.ts';
import {
  appIn,
  isApart,
  type Named,
  needsNewDocument,
} from '../../shared/apps/apart.ts';
import type { OwnAnswer } from '../../shared/own-calls.ts';
import type { SideEvent } from '../../shared/side/list.ts';
import { kindAt, mayAsk } from './apart.ts';
import type { Answer } from './check.ts';
import { behind, closedSession, type Kind, own } from './closed-session.ts';
import { OLD_PAGE, PAGES_ORIGIN, placeIn, projectAt } from './files.ts';
import type { OwnCalls } from './own-calls.ts';
import { CLICK_MS, createPresses } from './presses.ts';

export type { Kind };

const PAGES_PARTITION = 'persist:tuturuuu-pages';
/** Among samples nothing stays. This one is only in memory. */
const PASSING_PAGES_PARTITION = 'tuturuuu-pages-samples';

/**
 * What lies over the apps keeps nothing on the disk, and shares no storage and
 * no channel. It has no way to Lumen's engine, goes to no other page, and what
 * it asked before a lock doesn't count after it.
 */
const OVER_PARTITION = {
  settings: 'tuturuuu-settings',
  search: 'tuturuuu-search',
} as const satisfies Record<Exclude<Kind, 'apps'>, string>;
/**
 * All that a press without a mouse and without a key can do. A page can make
 * the browser report one, by `click()` on a label, for some seconds after a real
 * click. So nothing that moves, sends, deletes or opens belongs here. A new name
 * needs a security review.
 */
const PRESSED: readonly unknown[] = [
  ...['home.add', 'home.done', 'home.finish', 'home.reopen'],
];
const LINK_LENGTH = 2_048;
/** A page that hangs must not keep the app open. */
const PAGE_LIMIT_MS = 2_000;
const SAVE_LIMIT_MS = 5_000;
/** Chromium's number for a load that another one replaced. */
const ABORTED = -3;
/** A page that isn't complete by then is shown as it is. */
export const DRAWN_LIMIT_MS = 2_000;

export type PagesView = {
  view: WebContentsView;
  readonly passing: boolean;
  /** Loads the page at this place. False if that did not work. */
  show(place?: string): Promise<boolean>;
  /**
   * Resolves once the first page of this app is complete, so that nothing in it
   * moves any more. It has to be in the window by then, or it never draws.
   */
  drawn(app: string): Promise<void>;
  /** Tells the page something. */
  send(
    channel: 'pages:go' | 'pages:change' | 'pages:clear',
    value?: string
  ): void;
  /**
   * Ends the document that is there and loads the same place once more. With
   * `to`, the page was on its way there, and is told so again afterwards.
   */
  loadAnew(to?: string | null): void;
  /** Another project of Lumen opens now. The next question finds it anew. */
  forgetProject(): void;
  /** Something was done in the sidebar, or with null: it needs the list. */
  sendSide(event: SideEvent | null): void;
  /** Settings lies over it. Then no click counts here, now or afterwards. */
  setBehind(isBehind: boolean): void;
  /** False if there is nothing to go back to. */
  back(): boolean;
  /** False if something in the page could not be saved. */
  save(updating?: boolean): Promise<boolean>;
  /** Asks the page. Null when it does not answer in time. */
  ask(code: string): Promise<unknown>;
  /** Resolves when nothing of a passing page is left in memory. */
  close(): Promise<void>;
};

export function createPagesView(options: {
  kind: Kind;
  colour: string;
  bridge: Omit<BridgeHost, 'samples'>;
  passing: boolean;
  /** Answers what the page asks of this Mac. */
  own: OwnCalls;
  /** The list that an app gives to the sidebar of the window. */
  side?: {
    heard(app: string | null, what: unknown, value: unknown): void;
    gone(): void;
  };
  /** The page has text that is not saved. True: leave it anyway. */
  leaves(): boolean;
  /** Shows the whole address and asks before it opens. */
  openLink(url: string): void;
  /** Somebody clicked the way to Lumen's own page. */
  toOld(): void;
  /** The page went to another place by itself. */
  moved(place: string): void;
  /** The page is gone. */
  lost(): void;
}): PagesView {
  const { kind } = options;
  const isOver = kind !== 'apps';
  const appsPartition = options.passing
    ? PASSING_PAGES_PARTITION
    : PAGES_PARTITION;
  const partition = kind === 'apps' ? appsPartition : OVER_PARTITION[kind];
  const view = new WebContentsView({
    webPreferences: {
      session: closedSession(partition, kind),
      preload: fileURLToPath(
        new URL('../../preload/pages.cjs', import.meta.url)
      ),
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      // The preload removes WebRTC in every frame. In a frame it offers nothing.
      nodeIntegrationInSubFrames: true,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
      devTools: false,
      spellcheck: false,
      focusOnNavigation: false,
      // The page writes no file by itself. The app does it, in `save-file.ts`.
      disableBlinkFeatures: 'FileSystemAccessLocal',
      // <link rel=dns-prefetch> ignores every other rule. This stops it.
      additionalArguments: ['--blink-settings=dnsPrefetchingEnabled=false'],
    },
  });
  view.setBackgroundColor(options.colour);
  const { webContents: contents } = view;
  if (!isOver) keepColours(contents, pagesTitleRoom, onTitleRoom);
  own[kind] = contents;
  const bridge: Bridge = createBridge({
    ...options.bridge,
    samples: options.passing,
  });

  /** The document that is there now, and the app that it was loaded for. */
  let page: (Page & { readonly app: Named | null }) | null = null;
  /** It loads again for another app. Where to go is told to it afterwards. */
  let isAgain = false;
  /** Only a new document surely closes the microphone, so nothing may stop it. */
  let isForced = false;
  let later: string | null = null;
  // The engine pins its project by Page identity. Share that identity only
  // within the same Lumen Settings document, account and lock interval.
  let lumenPage: Page | undefined;
  let route = new AbortController();
  const endRoute = () => {
    route.abort();
    route = new AbortController();
  };
  const leavePage = () => {
    endRoute();
    lumenPage = undefined;
    const last = page;
    page = null;
    if (!last) return;
    bridge.end(last);
    options.side?.gone();
  };
  const isHere = (
    frame: Electron.WebFrameMain | null,
    project: string | null
  ) =>
    own[kind] === contents &&
    !contents.isDestroyed() &&
    frame !== null &&
    frame === contents.mainFrame &&
    projectAt(frame.url) === project;
  const listening = isOver
    ? undefined
    : watchMicrophone(
        contents,
        (frame) => page !== null && isHere(frame, page.project),
        () => {
          isForced = true;
          again();
        }
      );
  contents.on('did-start-navigation', ({ isMainFrame, isSameDocument }) => {
    if (isMainFrame) presses.forget();
    if (isMainFrame && !isSameDocument) leavePage();
  });
  contents.on('did-navigate', (_event, url) => {
    leavePage();
    // The document before is gone, and its microphone with it.
    isForced = false;
    listening?.gone();
    const project = projectAt(url);
    if (project === undefined) return;
    const next: typeof page = {
      project,
      app: appIn(url),
      get route() {
        return route.signal;
      },
      isCurrent: () =>
        page === next &&
        !contents.isDestroyed() &&
        isHere(contents.mainFrame, project),
    };
    page = next;
  });
  /** The address belongs to this view, and to no other one. */
  const isInPlace = () =>
    !contents.isDestroyed() && kindAt(contents.mainFrame.url) === kind;
  /** The address names another app than the one this document is for. */
  const isElsewhere = (from: typeof page) => {
    if (!from || from !== page || contents.isDestroyed()) return false;
    return needsNewDocument(from.app, appIn(contents.mainFrame.url));
  };
  let isLeaving = false;
  /** Loads the page again there. What is typed is saved first, or it stays. */
  const loadApart = async () => {
    const from = page;
    if (isLeaving || !isElsewhere(from)) return;
    isLeaving = true;
    try {
      if (!(await save()) || !isElsewhere(from)) return;
      isAgain = true;
      contents.reload();
    } finally {
      isLeaving = false;
    }
  };
  contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
    if (isMainFrame) endRoute();
    if (isMainFrame && appIn(url) !== 'chat') listening?.end();
    if (!isMainFrame || projectAt(url) === undefined) return;
    if (isOver && !isInPlace()) {
      leavePage();
      options.lost();
      return;
    }
    options.moved(placeIn(url));
    void loadApart();
  });
  /** It is there, did not come, or the person stays where they are. */
  const settled = () => {
    const place = later;
    later = null;
    isAgain = false;
    return place;
  };
  contents.on('did-finish-load', () => {
    const place = settled();
    if (place !== null && page) contents.send('pages:go', place);
  });
  contents.on('did-fail-load', (_event, code, _why, _url, isMainFrame) => {
    if (!isMainFrame || !isAgain) return;
    settled();
    // Nothing is there now, unless another load took its place.
    if (code !== ABORTED) options.lost();
  });
  contents.on('destroyed', () => {
    leavePage();
    if (own[kind] === contents) own[kind] = null;
  });
  contents.on('render-process-gone', () => {
    leavePage();
    isForced = false;
    listening?.gone();
    options.lost();
  });
  if (!isOver) {
    contents.ipc.on('pages:side', ({ senderFrame }, what, value) => {
      if (!page || !isHere(senderFrame, page.project)) return;
      // A page hands on only the keyboard that it holds: not from Settings.
      if (what === 'focus' && (isBehind || !contents.isFocused())) return;
      // The app is the one in the address, whatever the list says.
      if (isInPlace() && !isElsewhere(page))
        options.side?.heard(appIn(contents.mainFrame.url), what, value);
    });
    contents.ipc.handle(
      'pages:call',
      async ({ senderFrame }, number, name, values): Promise<Answer> => {
        const asking = page;
        return asking &&
          isHere(senderFrame, asking.project) &&
          isInPlace() &&
          !isApart(asking.app)
          ? bridge.call(asking, number, name, values)
          : { ok: false, status: 0, code: 'cancelled' };
      }
    );
    contents.ipc.on('pages:stop', ({ senderFrame }, number) => {
      if (page && isHere(senderFrame, page.project)) bridge.stop(page, number);
    });
  }

  /** One that only the page heard. `reported.ts` says what it may start. */
  const presses = createPresses(() =>
    page && !isLocked() && isInPlace()
      ? { page, place: contents.mainFrame.url, lockTurn: lockTurn() }
      : null
  );
  contents.on('blur', presses.forget);
  contents.ipc.on('pages:pressed', ({ senderFrame }) => {
    if (page && isHere(senderFrame, page.project)) presses.report();
  });
  /** A press of the mouse or of Enter or Space. It opens one thing at most. */
  let click = 0;
  /** One that only the page's browser has reported. It counts for `PRESSED`. */
  let press = 0;
  /** The last one that the app itself saw. It stays when `click` is used up. */
  let seenAt = 0;
  /** When a report of `presses` was used. Nothing else counts beside it. */
  let usedAt = 0;
  const wasReported = () => {
    const isStill = presses.wasReported();
    if (isStill) usedAt = Date.now();
    return isStill;
  };
  // A direction key may move a widget, never open anything else.
  let homeMove: { time: number; route: AbortController; turn: number } | null =
    null;
  let isBehind = false;
  /** How often something has come over this page. */
  let covers = 0;
  contents.on('before-mouse-event', (_event, { type }) => {
    presses.mouse(type);
    if (isBehind) return;
    if (type === 'mouseDown') {
      homeMove = null;
      click = seenAt = Date.now();
    }
    // Someone may have held it down for a while.
    else if (type === 'mouseUp') {
      seenAt = Date.now();
      if (click) click = seenAt;
    }
  });
  contents.on('before-input-event', (_event, { type, key, isAutoRepeat }) => {
    presses.key(type, key, isAutoRepeat);
    if (isBehind || type !== 'keyDown') return;
    homeMove = null;
    if (isAutoRepeat) return;
    if (
      !isLocked() &&
      page?.app === 'home' &&
      ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(key)
    ) {
      click = 0;
      homeMove = { time: Date.now(), route, turn: lockTurn() };
    }
    if (key === 'Enter' || key === ' ') click = seenAt = Date.now();
  });
  // VoiceOver and Voice Control press without a mouse and without a key, so the
  // preload says when the browser itself reports a press. One that was seen
  // above counts there, and never a second time here.
  contents.ipc.on('pages:press', ({ senderFrame }) => {
    if (isBehind || isLocked() || !page) return;
    if (!isHere(senderFrame, page.project) || !isInPlace()) return;
    if (Date.now() - Math.max(seenAt, usedAt) <= CLICK_MS) return;
    homeMove = null;
    press = Date.now();
  });
  /** Whatever asks first uses up both, also if it is refused. */
  const wasClicked = (name?: unknown): boolean => {
    const isNow = (at: number) => at !== 0 && Date.now() - at <= CLICK_MS;
    const isRight = isNow(click) || (PRESSED.includes(name) && isNow(press));
    click = press = 0;
    // One press does one thing, however it came.
    if (isRight) presses.wasReported();
    return isRight;
  };

  contents.ipc.handle(
    'pages:own',
    async ({ senderFrame }, name, value): Promise<OwnAnswer> => {
      const asking = page;
      const refused: OwnAnswer = { ok: false, why: 'failed' };
      if (!asking || !isHere(senderFrame, asking.project)) return refused;
      const at = appIn(contents.mainFrame.url);
      if (!isInPlace() || !mayAsk(kind, asking.app, name, value, at))
        return refused;
      if (
        name === 'settings.startEngine' &&
        (kind !== 'settings' ||
          !/^\/settings\/(models|api-keys|skills|lumen-memory|projects|datasets|data|backups|history|profile)(?:\/|$)/.test(
            placeIn(contents.mainFrame.url)
          ))
      )
        return refused;
      if (
        (name === 'models.state' ||
          (typeof name === 'string' &&
            (name.startsWith('localModels.') ||
              (kind === 'settings' && name.startsWith('dictation.'))))) &&
        (kind !== 'settings' ||
          !/^\/settings\/models(?:\/|$)/.test(placeIn(contents.mainFrame.url)))
      )
        return refused;
      const turn = lockTurn();
      const covered = covers;
      const lifetime = route.signal;
      let caller: Page = asking;
      if (
        typeof name === 'string' &&
        (name.startsWith('val.') ||
          name.startsWith('timer.') ||
          name === 'habits.timer' ||
          name === 'habits.pomodoro' ||
          name === 'settings.startEngine')
      ) {
        caller = {
          route: lifetime,
          project: asking.project,
          isCurrent: () =>
            !lifetime.aborted && asking.isCurrent() && lockTurn() === turn,
        };
      } else if (isOver) {
        // What a click does belongs to the project that the page shows.
        const pinned =
          kind === 'settings' &&
          typeof name === 'string' &&
          ['lumenSettings.', 'lumenData.', 'skills.'].some((start) =>
            name.startsWith(start)
          );
        if (pinned && lumenPage?.isCurrent()) caller = lumenPage;
        else {
          const scoped: Page = {
            project: asking.project,
            isCurrent: () =>
              asking.isCurrent() &&
              lockTurn() === turn &&
              (!pinned || lumenPage === scoped),
          };
          if (pinned) lumenPage = scoped;
          caller = scoped;
        }
      }
      const answer = await options.own(name, value, {
        wasClicked: () => {
          // The app asked for it, from a click outside this page. Once only.
          if (name === 'home.add' && at === 'home' && saving === asking) {
            saving = null;
            return true;
          }
          const move = homeMove;
          homeMove = null;
          return (
            wasClicked(name) ||
            (name === 'home.customize' &&
              at === 'home' &&
              !!move &&
              move.route === route &&
              move.turn === lockTurn() &&
              Date.now() - move.time <= CLICK_MS)
          );
        },
        wasReported,
        isBehind: () => isBehind,
        view: kind,
        page: caller,
        // Nobody listens behind Settings, also if it was there only for a while.
        isInPlace: () =>
          !lifetime.aborted &&
          lockTurn() === turn &&
          (name !== 'dictation.open' || covers === covered),
      });
      if (name === 'chat.skills' && (lifetime.aborted || lockTurn() !== turn))
        return refused;
      return asking.isCurrent() ? answer : refused;
    }
  );
  let saves = 0;
  /** The page whose half-typed task the app itself wants to have saved now. */
  let saving: Page | null = null;
  function save(updating = false): Promise<boolean> {
    const asked = page;
    if (!asked || contents.isDestroyed()) return Promise.resolve(!updating);
    saves += 1;
    const number = saves;
    saving = updating ? null : asked;
    return new Promise((resolve) => {
      const finish = (saved: boolean) => {
        clearTimeout(timer);
        if (number === saves) saving = null;
        contents.ipc.removeListener('pages:saved', answered);
        resolve(saved);
      };
      const answered = (
        { senderFrame }: Electron.IpcMainEvent,
        to: unknown,
        saved: unknown
      ) => {
        if (to === number && isHere(senderFrame, asked.project))
          finish(saved === true);
      };
      const timer = setTimeout(finish, SAVE_LIMIT_MS, false);
      contents.ipc.on('pages:saved', answered);
      contents.send('pages:save', number, updating);
    });
  }
  let drawings = 0;
  const again = (to: string | null = null) => {
    if (!page || contents.isDestroyed()) return;
    // From now on it may ask nothing more, and hears nothing.
    leavePage();
    isAgain = true;
    later = to ?? later;
    contents.reload();
  };

  contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  contents.on('will-attach-webview', (event) => event.preventDefault());
  contents.on('will-redirect', (event) => event.preventDefault());
  contents.on('will-frame-navigate', (event) => {
    if (!event.isMainFrame) event.preventDefault();
  });
  contents.setWindowOpenHandler(({ url }) => {
    if (url.length <= LINK_LENGTH && isOutsideLink(url))
      if (wasClicked() || wasReported()) options.openLink(url);
    return { action: 'deny' };
  });
  // Only the app loads pages, and only of a project that the engine names.
  contents.on('will-navigate', (event) => {
    event.preventDefault();
    if (isOver) return;
    const { url } = event;
    if (url === OLD_PAGE) {
      if (wasClicked()) options.toOld();
      return;
    }
    const project = projectAt(url);
    if (project === undefined) return;
    const from = page;
    const go = () => {
      if (from === page && !contents.isDestroyed())
        void contents.loadURL(url).catch(() => {});
    };
    if (project === null) go();
    else
      void bridge.hasProject(project).then((isThere) => {
        if (isThere) go();
      });
  });
  contents.on('will-prevent-unload', (event) => {
    if (isForced || options.leaves()) event.preventDefault();
    else settled();
  });

  return {
    view,
    passing: options.passing,
    async show(place = '/') {
      if (kindAt(`#${place}`) !== kind) return false;
      try {
        await contents.loadURL(`${PAGES_ORIGIN}/#${place}`);
        return true;
      } catch {
        return false;
      }
    },
    drawn(app) {
      if ((!page && !isAgain) || contents.isDestroyed())
        return Promise.resolve();
      drawings += 1;
      const number = drawings;
      return new Promise((resolve) => {
        const finish = () => {
          clearTimeout(timer);
          contents.ipc.removeListener('pages:drawn', answered);
          contents.off('did-finish-load', ask);
          resolve();
        };
        const answered = (_event: Electron.IpcMainEvent, to: unknown) => {
          if (to === number) finish();
        };
        const ask = () => {
          if (page && !contents.isDestroyed())
            contents.send('pages:draw', number, app, DRAWN_LIMIT_MS);
        };
        const timer = setTimeout(finish, DRAWN_LIMIT_MS);
        contents.ipc.on('pages:drawn', answered);
        // An app that stands alone loads as a new document, which has not been
        // asked: the question went with the document before it.
        contents.on('did-finish-load', ask);
        ask();
      });
    },
    send(channel, value) {
      if (channel === 'pages:clear') lumenPage = undefined;
      if (contents.isDestroyed()) return;
      if (isAgain && channel === 'pages:go') later = value ?? null;
      else if (page) contents.send(channel, value);
    },
    forgetProject() {
      lumenPage = undefined;
    },
    loadAnew(to = null) {
      again(to);
    },
    sendSide(event) {
      if (page && !contents.isDestroyed()) contents.send('pages:side', event);
    },
    setBehind(is) {
      isBehind = is;
      if (is) {
        covers += 1;
        behind.add(contents);
        listening?.end();
      } else behind.delete(contents);
      homeMove = null;
      click = 0;
      presses.setBehind(is);
    },
    back() {
      if (contents.isDestroyed()) return false;
      const { navigationHistory } = contents;
      if (!navigationHistory.canGoBack()) return false;
      navigationHistory.goBack();
      return true;
    },
    save,
    async ask(code) {
      if (!page || contents.isDestroyed()) return null;
      let late: NodeJS.Timeout | undefined;
      const silence = new Promise<null>((resolve) => {
        late = setTimeout(resolve, PAGE_LIMIT_MS, null);
      });
      const said = contents.executeJavaScript(code).catch(() => null);
      const answer: unknown = await Promise.race([said, silence]);
      clearTimeout(late);
      return answer;
    },
    async close() {
      leavePage();
      if (own[kind] === contents) own[kind] = null;
      if (!contents.isDestroyed()) contents.close();
      if (options.passing || isOver)
        await closedSession(partition, kind).clearStorageData();
    },
  };
}
