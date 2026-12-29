import { app, type BaseWindow, dialog } from 'electron';
import { appLanguage } from '../language.ts';
import { mustUnlockFirst } from '../lock/ask-first.ts';
import { whileOpen } from '../lock/state.ts';
import { hasUnsent, hasUnsentOfAccount } from './account.ts';

const en = {
  title: 'You have unsent text in Chat',
  quit: 'If you quit Tuturuuu now, this text is lost.',
  quitYes: 'Quit Anyway',
  signOut: 'If you sign out, this text is deleted from this computer.',
  signOutYes: 'Sign Out and Delete Text',
  stay: 'Go Back',
};
const vi: typeof en = {
  title: 'Bạn có nội dung chưa gửi trong Chat',
  quit: 'Nếu bạn thoát Tuturuuu bây giờ, nội dung này sẽ mất.',
  quitYes: 'Vẫn thoát',
  signOut: 'Nếu bạn đăng xuất, nội dung này sẽ bị xóa khỏi máy tính này.',
  signOutYes: 'Đăng xuất và xóa nội dung',
  stay: 'Quay lại',
};

/** True if the person gives the text up. A lock, Escape and Return keep it. */
const ask = async (
  window: BaseWindow | null,
  why: 'quit' | 'signOut'
): Promise<boolean> => {
  if (window && mustUnlockFirst(window)) return false;
  const t = appLanguage() === 'vi' ? vi : en;
  return whileOpen(async (signal) => {
    const box = {
      type: 'warning' as const,
      message: t.title,
      detail: t[why],
      buttons: [t.stay, t[`${why}Yes`]],
      defaultId: 0,
      cancelId: 0,
      signal,
    };
    const { response } = await (window
      ? dialog.showMessageBox(window, box)
      : dialog.showMessageBox(box));
    return response === 1;
  }, false);
};

/** Before the app's own menu goes to the page that signs out. */
export const maySignOut = (window: BaseWindow): true | Promise<boolean> =>
  hasUnsentOfAccount() ? ask(window, 'signOut') : true;

type Engine = { mayClose(unattended?: boolean): Promise<boolean> };
type Host = {
  window(): BaseWindow | null;
  show(): void;
  engine(): Engine | null | undefined;
};
let host: Host | null = null;
/** The person has given the text up, and the app is on its way out. */
let isAgreed = false;
let isAsking = false;

/**
 * On a Mac the app goes on without a window, and the text with it. When it then
 * quits, no window is left that could ask.
 */
function quits(event: { preventDefault(): void }): void {
  const window = host?.window();
  if ((window && !window.isDestroyed()) || isAgreed || !hasUnsent()) return;
  event.preventDefault();
  if (isAsking) return;
  isAsking = true;
  void ask(null, 'quit')
    .catch(() => false)
    .then((isYes) => {
      isAsking = false;
      isAgreed = isYes;
      if (isYes) app.quit();
      // The text is in there. A locked app shows how to open it.
      else host?.show();
    });
}

/**
 * Whether the window may close. Unsent text outlives the window, but not the
 * app, so it is asked about only when the app ends as well.
 */
export function guardUnsent(
  window: () => { window: BaseWindow } | null,
  show: () => void,
  engine: Host['engine']
) {
  if (!host) app.on('before-quit', quits);
  host = { window: () => window()?.window ?? null, show, engine };
  return async (unattended = false, isQuitting = false): Promise<boolean> => {
    isAgreed = false;
    const ends = unattended || isQuitting || process.platform !== 'darwin';
    let isGivenUp = false;
    if (ends && hasUnsent()) {
      if (unattended) return false;
      isGivenUp = await ask(window()?.window ?? null, 'quit');
      if (!isGivenUp) return false;
    }
    if (!((await engine()?.mayClose(unattended)) ?? true)) return false;
    isAgreed = isGivenUp;
    return true;
  };
}
