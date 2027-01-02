import { app, type BaseWindow, dialog } from 'electron';
import { appLanguage } from '../language.ts';
import { mustUnlockFirst } from '../lock/ask-first.ts';
import { whileOpen } from '../lock/state.ts';
import { hasUnsent, whileSameAccount, whoseUnsent } from './account.ts';
import { stays } from '../updates/stays.ts';

const en = {
  title: 'You have unsent text in Chat',
  quit: 'If you quit Tuturuuu now, this text is lost.',
  quitYes: 'Quit Anyway',
  signOut: 'If you sign out, this text is deleted from this computer.',
  signOutYes: 'Sign Out and Delete Text',
  stay: 'Go Back',
  // For text that isn't surely of the person here. It says nothing about it.
  plainTitle: 'Quit Tuturuuu now?',
  plain:
    'Something in Tuturuuu may not be finished. If you quit now, it may be lost.',
  unsureTitle: 'You can’t sign out right now',
  unsure:
    'Tuturuuu can’t tell at the moment who is signed in. Try again in a moment. If that doesn’t help, quit Tuturuuu and open it again.',
  ok: 'OK',
};
const vi: typeof en = {
  title: 'Bạn có nội dung chưa gửi trong Chat',
  quit: 'Nếu bạn thoát Tuturuuu bây giờ, nội dung này sẽ mất.',
  quitYes: 'Vẫn thoát',
  signOut: 'Nếu bạn đăng xuất, nội dung này sẽ bị xóa khỏi máy tính này.',
  signOutYes: 'Đăng xuất và xóa nội dung',
  stay: 'Quay lại',
  plainTitle: 'Thoát Tuturuuu bây giờ?',
  plain:
    'Có thể vẫn còn việc chưa xong trong Tuturuuu. Nếu bạn thoát bây giờ, phần đó có thể bị mất.',
  unsureTitle: 'Hiện chưa thể đăng xuất',
  unsure:
    'Tuturuuu hiện chưa xác định được ai đang đăng nhập. Hãy thử lại sau giây lát. Nếu vẫn không được, hãy thoát Tuturuuu rồi mở lại.',
  ok: 'OK',
};
const wordsNow = () => (appLanguage() === 'vi' ? vi : en);

/** The box closes as soon as the app locks or the sign-in changes. */
const answerTo = (
  window: BaseWindow | null,
  box: { message: string; detail: string; buttons: string[] },
  stop?: AbortSignal
): Promise<number> =>
  whileOpen(
    (locked) =>
      whileSameAccount(async (changed) => {
        const asked = {
          ...{ type: 'warning' as const, ...box, defaultId: 0, cancelId: 0 },
          signal: AbortSignal.any([locked, changed, ...(stop ? [stop] : [])]),
        };
        const { response } = await (window
          ? dialog.showMessageBox(window, asked)
          : dialog.showMessageBox(asked));
        return response;
      }, 0),
    0
  );

/**
 * True if the person gives the text up. A lock, another account, Escape, Return
 * and a box that fails all keep it, and the next try asks again.
 */
async function ask(
  window: BaseWindow | null,
  why: 'quit' | 'signOut',
  stop?: AbortSignal
): Promise<boolean> {
  const t = wordsNow();
  const isPlain = why === 'quit' && ['other', 'unsure'].includes(whoseUnsent());
  try {
    if (window && mustUnlockFirst(window)) return false;
    const box = {
      message: isPlain ? t.plainTitle : t.title,
      detail: isPlain ? t.plain : t[why],
      buttons: [t.stay, t[`${why}Yes`]],
    };
    return (await answerTo(window, box, stop)) === 1;
  } catch {
    return false;
  }
}

/** Nobody can agree for an account while it isn't clear which one is here. */
async function sayUnsure(window: BaseWindow): Promise<false> {
  const t = wordsNow();
  const box = { message: t.unsureTitle, detail: t.unsure, buttons: [t.ok] };
  await answerTo(window, box).catch(() => 0);
  return false;
}

/** Before the app's own menu goes to the page that signs out. */
export function maySignOut(window: BaseWindow): true | Promise<boolean> {
  const whose = whoseUnsent();
  if (whose === 'unsure') return sayUnsure(window);
  // What was typed without an account stays, so nothing of it is lost.
  return whose === 'account' ? ask(window, 'signOut') : true;
}

type Engine = { mayClose(unattended?: boolean): Promise<boolean> };
type Host = {
  window(): BaseWindow | null;
  show(): void;
  engine(): Engine | null | undefined;
};
let host: Host | null = null;
/** The person has given the text up, and the app is on its way out. */
let isAgreed = false;
/** The question that is open without a window. */
let alone: AbortController | null = null;

/**
 * On a Mac the app goes on without a window, and the text with it. When it then
 * quits, no window is left that could ask.
 */
function quits(event: { preventDefault(): void }): void {
  const window = host?.window();
  if ((window && !window.isDestroyed()) || isAgreed || !hasUnsent()) return;
  event.preventDefault();
  if (alone) return;
  const mine = new AbortController();
  alone = mine;
  void ask(null, 'quit', mine.signal).then((isYes) => {
    // The person has opened the app again meanwhile, so it stays.
    if (alone !== mine) return;
    alone = null;
    isAgreed = isYes;
    if (isYes) app.quit();
    // The text is in there. A locked app shows how to open it.
    else host?.show();
  });
}

/**
 * Whether the window may close. Unsent text outlives the window, but not the
 * app, so it is asked about only when the app ends as well. Called for each new
 * window, which also ends an attempt to quit from before it.
 */
export function guardUnsent(
  window: () => { window: BaseWindow } | null,
  show: () => void,
  engine: Host['engine']
) {
  if (!host) app.on('before-quit', quits);
  host = { window: () => window()?.window ?? null, show, engine };
  isAgreed = false;
  alone?.abort();
  alone = null;
  return async (unattended = false, isQuitting = false): Promise<boolean> => {
    isAgreed = false;
    const ends = unattended || isQuitting || process.platform !== 'darwin';
    let isGivenUp = false;
    if (ends && hasUnsent()) {
      if (unattended) return stays.because('draft');
      isGivenUp = await ask(window()?.window ?? null, 'quit');
      if (!isGivenUp) return false;
    }
    if (!((await engine()?.mayClose(unattended)) ?? true)) return false;
    isAgreed = isGivenUp;
    return true;
  };
}
