import type { Anchor } from './badge.ts';
import { fileURLToPath } from 'node:url';
import { WebContentsView } from 'electron';
import {
  NOTICE_ACTS,
  type NoticeAct,
  type NoticeState,
} from '../../shared/update-notice.ts';
import type { AppWindow } from '../app-window.ts';
import { giveFont } from '../bar-font.ts';
import { isLocked } from '../lock/state.ts';
import { noticeLook } from '../theme/theme.ts';
import { NOTICE_PAGE } from './notice-page.ts';
import { noticeLabel } from './notice-state.ts';

const WIDTH = 352;
const EDGE = 16;
/** A press this soon after the button came was meant for what was there before. */
const TOO_SOON_MS = 500;

export type NoticeView = {
  readonly window: AppWindow;
  readonly isClosed: boolean;
  /** Somebody can see the card, as far as this view knows. */
  readonly isShown: boolean;
  /** Beside `at`, the button that asked for it, or in the corner. */
  show(state: NoticeState, at?: Anchor): void;
  focus(): void;
  close(): void;
};

/**
 * A small view in the corner of the window, only as large as its card, so the
 * rest of the window goes on. It never takes the keyboard by itself.
 */
export function createNoticeView(
  window: AppWindow,
  does: (act: NoticeAct) => void,
  shown: () => void = () => {},
  now: () => number = Date.now
): NoticeView {
  const view = new WebContentsView({
    webPreferences: {
      // Never written to disk.
      partition: 'update-notice',
      preload: fileURLToPath(
        new URL('../../preload/update-notice.cjs', import.meta.url)
      ),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      focusOnNavigation: false,
    },
  });
  const contents = view.webContents;
  const { window: frame, notices } = window;
  let state: NoticeState | null = null;
  let anchor: Anchor | undefined;
  let offered: NoticeAct | null = null;
  let offeredAt = 0;
  let isReady = false;
  let isClosed = false;
  let wantsFocus = false;
  /** Unknown until the page has measured itself. Until then nothing shows. */
  let height = 0;

  contents.on('will-navigate', (event) => event.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.session.setPermissionRequestHandler((_contents, _name, answer) =>
    answer(false)
  );
  contents.session.setPermissionCheckHandler(() => false);
  view.setBackgroundColor('#00000000');
  view.setVisible(false);

  const place = () => {
    if (isClosed || frame.isDestroyed()) return;
    const space = frame.getContentBounds();
    const scale = Number.parseInt(
      noticeLook().colours['--text-size'] ?? '',
      10
    );
    const wide = Math.round((WIDTH * (scale || 100)) / 100);
    const width = Math.max(1, Math.min(wide, space.width - 2 * EDGE));
    // One line for the measuring, as nothing is laid out in no space at all.
    const tall = Math.max(1, Math.min(height, space.height - 2 * EDGE));
    // Beside the button that asked for it, or in the corner.
    const right = space.width - width - EDGE;
    const bottom = space.height - tall - EDGE;
    view.setBounds({
      x: anchor
        ? Math.min(right, Math.round(anchor.x + anchor.width + EDGE / 2))
        : right,
      y: anchor
        ? Math.max(EDGE, Math.round(anchor.y + anchor.height - tall))
        : bottom,
      ...{ width, height: tall },
    });
  };
  const send = () => {
    if (!state || !isReady || isClosed || contents.isDestroyed()) return;
    place();
    const label = noticeLabel(state.language === 'vi');
    contents.send('update-notice:state', state, label, noticeLook());
  };
  const close = () => {
    if (isClosed) return;
    isClosed = true;
    frame.removeListener('resize', place);
    frame.removeListener('closed', close);
    const hadKeyboard = !contents.isDestroyed() && contents.isFocused();
    if (!frame.isDestroyed()) notices?.remove(view);
    if (!contents.isDestroyed()) contents.close();
    if (hadKeyboard && !frame.isDestroyed()) notices?.leave();
  };
  const focus = () => {
    wantsFocus = height === 0;
    if (!wantsFocus && !isClosed && !isLocked()) contents.focus();
  };

  contents.ipc.on('update-notice:height', (_event, value: unknown) => {
    if (!Number.isSafeInteger(value) || Number(value) <= 0) return;
    height = Number(value);
    place();
    view.setVisible(true);
    if (wantsFocus) focus();
    shown();
  });
  contents.ipc.on('update-notice:do', (_event, value: unknown) => {
    const act = NOTICE_ACTS.find((one) => one === value);
    if (!act || !state || isLocked()) return;
    if (act === 'later') {
      if (state.later) does(act);
      return;
    }
    if (act === offered && now() - offeredAt >= TOO_SOON_MS) does(act);
  });
  contents.ipc.on('update-notice:leave', () => notices?.leave());
  contents.on('dom-ready', () => {
    isReady = true;
    void giveFont(contents);
    send();
  });
  // The next news makes another one.
  contents.on('render-process-gone', close);
  frame.on('resize', place);
  frame.on('closed', close);
  place();
  notices?.add(view);
  void contents.loadURL(NOTICE_PAGE).catch(close);

  return {
    window,
    get isClosed() {
      return isClosed;
    },
    get isShown() {
      return !isClosed && height > 0;
    },
    show(next, at) {
      anchor = at;
      const act = next.main?.act ?? null;
      if (act !== offered) offeredAt = now();
      offered = act;
      state = next;
      send();
    },
    ...{ focus, close },
  };
}
