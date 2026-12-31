import { fileURLToPath } from 'node:url';
import {
  protocol,
  type Session,
  session,
  type WebContents,
  WebContentsView,
} from 'electron';
import type { Language } from '../../page/dates.ts';
import { onChoices } from '../choices/now.ts';
import { isLocked, lockTurn, whenOpen } from '../lock/state.ts';
import { filterRequests } from '../offline/gate.ts';
import { PAGES_SCHEME } from '../pages/files.ts';
import type { Answer } from './calls.ts';
import type { SideLists } from '../side/lists.ts';
import { macTitleRoom, onTitleRoom } from '../side/title-room.ts';
import { keepColours } from '../theme/live-style.ts';
import { plannerColours } from '../theme/theme.ts';
import { answer, MESSAGE_URL, OWN_ORIGIN, PAGE_URL, SCHEME } from './files.ts';
import { PageSide } from './side.ts';

/** Before the app is ready, or the address has none of these rights. */
export function registerOwnScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: SCHEME,
      privileges: { standard: true, secure: true, corsEnabled: true },
    },
    // The app's own pages. No other origin may read them.
    { scheme: PAGES_SCHEME, privileges: { standard: true, secure: true } },
  ]);
}

/** The views that may load anything in the closed-off session. */
const views = new Map<WebContents, string>();
let html = '';

/** A session in memory that has no way out of the app. */
function closedSession(language: Language): Session {
  const own = session.fromPartition('this-mac');
  if (own.protocol.isProtocolHandled(SCHEME)) return own;
  own.setPermissionRequestHandler((_contents, _name, reply) => reply(false));
  own.setPermissionCheckHandler(() => false);
  own.setDevicePermissionHandler(() => false);
  own.on('will-download', (event) => event.preventDefault());
  // WebRTC may still use TCP through a relay. This proxy leads nowhere.
  void own.setProxy({
    mode: 'fixed_servers',
    proxyRules: 'http://127.0.0.1:1',
    proxyBypassRules: '<-loopback>',
  });
  filterRequests(own, ({ url, resourceType, frame }, reply) => {
    const allowed = [...views].some(([contents, address]) => {
      if (contents.isDestroyed()) return false;
      if (resourceType === 'mainFrame') return url === address;
      return (
        frame === contents.mainFrame &&
        url.startsWith(`${OWN_ORIGIN}/`) &&
        ['script', 'stylesheet', 'font'].includes(resourceType)
      );
    });
    reply({ cancel: !allowed });
  });
  own.protocol.handle(SCHEME, ({ url }) => answer(url, language, () => html));
  return own;
}

function closedView(
  language: Language,
  address: string,
  preload: string,
  colour: string
): WebContentsView {
  const view = new WebContentsView({
    webPreferences: {
      session: closedSession(language),
      preload: fileURLToPath(
        new URL(`../../preload/${preload}`, import.meta.url)
      ),
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      // The preload removes WebRTC in every frame. In a frame it offers nothing.
      nodeIntegrationInSubFrames: true,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
      spellcheck: false,
      focusOnNavigation: false,
      // <link rel=dns-prefetch> ignores every other rule. This stops it.
      additionalArguments: ['--blink-settings=dnsPrefetchingEnabled=false'],
    },
  });
  view.setBackgroundColor(colour);
  keepColours(view.webContents, plannerColours);
  keepColours(view.webContents, macTitleRoom, onTitleRoom);
  const { webContents: contents } = view;
  views.set(contents, address);
  contents.on('destroyed', () => views.delete(contents));
  contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  contents.on('will-navigate', (event) => event.preventDefault());
  contents.on('will-frame-navigate', (event) => event.preventDefault());
  contents.on('will-redirect', (event) => event.preventDefault());
  contents.on('will-attach-webview', (event) => event.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  return view;
}

type Asked = { senderFrame: Electron.WebFrameMain | null };
/** Only the page itself, at its exact address, is ever answered. */
const isOwn = (contents: WebContents, { senderFrame }: Asked) =>
  senderFrame !== null &&
  senderFrame === contents.mainFrame &&
  senderFrame.url === views.get(contents);

const SAVE_LIMIT_MS = 5_000;
/** A view that comes back has this long to draw a new frame. */
const DRAW_LIMIT_MS = 100;

/** Resolves once the view can cover another one without a flash. */
export function drawn({ webContents }: WebContentsView): Promise<void> {
  if (!webContents || webContents.isDestroyed()) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, DRAW_LIMIT_MS);
    webContents.ipc.once('this-mac:drawn', () => {
      clearTimeout(timer);
      resolve();
    });
    webContents.send('this-mac:draw');
  });
}

export type OwnPage = {
  ready(): boolean;
  responsive(): Promise<boolean>;
  view: WebContentsView;
  /** Something changed; the page asks again. */
  changed(): void;
  /** The screen that the person sees. Null: none of this page. */
  inFront(screen: string | null): void;
  /**
   * Loads it again, with nothing open. The one that goes is heard no more, and
   * the next one gets its answers only after `change`.
   */
  again(change?: Promise<unknown>): void;
  /** False if something in it could not be saved. */
  save(updating?: boolean): Promise<boolean>;
  layoutSave(): Promise<boolean> | null;
};

/** Home, Tasks and Calendar. */
export function createPageView(
  language: Language,
  colour: string,
  call: (
    name: unknown,
    value: unknown,
    mayWrite: () => boolean
  ) => Promise<Answer>,
  lists: SideLists | undefined
): OwnPage {
  const view = closedView(language, PAGE_URL, 'this-mac.cjs', colour);
  const { webContents: contents } = view;
  /** The document that is heard. Null while another one is on its way. */
  let heard: object | null = {};
  let changing: Promise<unknown> = Promise.resolve();
  const side =
    lists && new PageSide(contents, lists, (event) => isOwn(contents, event));
  contents.on('did-start-navigation', ({ isMainFrame, isSameDocument }) => {
    if (isMainFrame && !isSameDocument) side?.gone();
  });
  contents.on('destroyed', () => side?.at(null));
  contents.on('did-navigate', () => {
    heard = {};
  });
  let layoutSave: Promise<boolean> | null = null;
  contents.ipc.handle(
    'this-mac:call',
    async (event, name: unknown, value: unknown): Promise<Answer> => {
      const from = heard;
      const turn = lockTurn();
      if (!from || !isOwn(contents, event)) return { ok: false, why: 'failed' };
      const writing = name === 'customizeHome';
      if (writing && layoutSave) return { ok: false, why: 'failed' };
      const answerWhenOpen = async (): Promise<Answer> => {
        // While the app is locked, nothing is read and nothing comes back.
        await whenOpen();
        await changing;
        // A save that has begun before the lock is refused, and the text stays.
        const layout = name === 'customizeHome' || name === 'homeLayout';
        const mayWrite = () =>
          !isLocked() && heard === from && (!layout || turn === lockTurn());
        const answer = await call(name, value, mayWrite);
        await whenOpen();
        if (layout && !mayWrite()) return { ok: false, why: 'failed' };
        return answer;
      };
      const result = answerWhenOpen();
      if (writing) {
        layoutSave = result
          .then(
            (answer) => answer.ok,
            () => false
          )
          .finally(() => {
            layoutSave = null;
          });
      }
      return result;
    }
  );
  let loaded = false;
  let missed = false;
  const changed = () => {
    if (contents.isDestroyed()) return;
    if (loaded) contents.send('this-mac:change');
    else missed = true;
  };
  contents.on('destroyed', onChoices(changed));
  contents.on('did-finish-load', () => {
    loaded = true;
    if (missed) changed();
    missed = false;
    // Its list is of the next planner, so that one has to be there first.
    const [from, change] = [heard, changing];
    void change.then(() => {
      if (from && heard === from && changing === change) side?.ready();
    });
  });
  const load = () => void contents.loadURL(PAGE_URL).catch(() => {});
  // Everything saved is in the store, so a new page shows it all again.
  const again = (change?: Promise<unknown>) => {
    side?.gone();
    if (change) changing = change.catch(() => {});
    loaded = false;
    heard = null;
    if (!contents.isDestroyed()) load();
  };
  contents.on('render-process-gone', () => again());
  load();
  return {
    view,
    changed,
    layoutSave: () => layoutSave,
    ready: () =>
      loaded &&
      !contents.isDestroyed() &&
      !contents.isCrashed() &&
      !contents.isLoadingMainFrame() &&
      contents.getURL() === PAGE_URL,
    inFront: (screen) => side?.at(screen),
    again,
    responsive() {
      if (!loaded || contents.isDestroyed()) return Promise.resolve(false);
      const nonce = performance.now();
      return new Promise<boolean>((resolve) => {
        const finish = (ok: boolean) => {
          clearTimeout(timer);
          contents.ipc.removeListener('this-mac:alive', answered);
          resolve(ok);
        };
        const answered = (event: Electron.IpcMainEvent, id: unknown) => {
          if (id === nonce && isOwn(contents, event)) finish(true);
        };
        const timer = setTimeout(finish, SAVE_LIMIT_MS, false);
        contents.ipc.on('this-mac:alive', answered);
        try {
          contents.send('this-mac:health', nonce);
        } catch {
          finish(false);
        }
      });
    },
    save(updating = false) {
      if (!loaded || contents.isDestroyed()) return Promise.resolve(!updating);
      return new Promise((resolve) => {
        const finish = (saved: boolean) => {
          clearTimeout(timer);
          contents.ipc.removeListener('this-mac:saved', answered);
          resolve(saved);
        };
        const answered = (event: Electron.IpcMainEvent, saved: unknown) => {
          if (isOwn(contents, event)) finish(saved === true);
        };
        const timer = setTimeout(finish, SAVE_LIMIT_MS, false);
        contents.ipc.on('this-mac:saved', answered);
        contents.send('this-mac:save', updating);
      });
    },
  };
}

export type MessagePage = {
  view: WebContentsView;
  show(body: string): void;
};

/** A page the app writes. It has no script; the app hears its buttons. */
export function createMessageView(
  language: Language,
  colour: string,
  clicked: (button: string, on: readonly string[]) => void
): MessagePage {
  const view = closedView(
    language,
    MESSAGE_URL,
    'this-mac-message.cjs',
    colour
  );
  const { webContents: contents } = view;
  contents.ipc.on('this-mac:do', (event, button: unknown, on: unknown) => {
    if (isLocked() || !isOwn(contents, event)) return;
    if (typeof button !== 'string') return;
    const names = Array.isArray(on) ? on : [];
    clicked(
      button,
      names.filter((name) => typeof name === 'string')
    );
  });
  return {
    view,
    show(body) {
      html = body;
      void contents.loadURL(MESSAGE_URL).catch(() => {});
    },
  };
}
