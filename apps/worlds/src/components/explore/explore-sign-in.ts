import { WORLDS_SESSION_STATUS_PATH } from '../../mount.ts';

const RETURN_KEY = 'worlds:hall-return';
/** As long as the Worker keeps a started sign-in. */
const RETURN_WINDOW_MS = 10 * 60 * 1000;

export type HallSignIn = {
  /** True only when Worlds says that the sign-in no longer counts. */
  isOver: () => Promise<boolean>;
  /** Leaves for the sign-in and remembers to join the hall afterwards. */
  start: (href: string) => void;
  /** Whether this page load is that return. Answers true once at most. */
  takeReturn: () => boolean;
};

async function isOver() {
  try {
    const response = await fetch(WORLDS_SESSION_STATUS_PATH, {
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    return response.status === 401;
  } catch {
    return false;
  }
}

// Only the tab starting this attempt can consume its successful callback.
// A cancelled sign-in has neither the fragment nor the completion cookie.
function rememberReturn(href: string) {
  try {
    const join = crypto.randomUUID().replaceAll('-', '');
    sessionStorage.setItem(
      RETURN_KEY,
      JSON.stringify({ join, at: Date.now() })
    );
    return href + '&join=' + join;
  } catch {
    return href;
  }
}

function takeReturn() {
  try {
    const note = sessionStorage.getItem(RETURN_KEY);
    sessionStorage.removeItem(RETURN_KEY);
    const join = /^#join=([a-f0-9]{32})$/.exec(window.location.hash)?.[1];
    if (!join) return false;
    window.history.replaceState(
      window.history.state,
      '',
      window.location.pathname + window.location.search
    );
    if (
      !note ||
      !document.cookie
        .split(';')
        .some((part) => part.trim() === '__Secure-worlds_join=' + join)
    )
      return false;
    const saved = JSON.parse(note);
    const age = Date.now() - saved.at;
    return saved.join === join && age >= 0 && age < RETURN_WINDOW_MS;
  } catch {
    return false;
  }
}

export const hallSignIn: HallSignIn = {
  isOver,
  start(href) {
    window.location.assign(rememberReturn(href));
  },
  takeReturn,
};
