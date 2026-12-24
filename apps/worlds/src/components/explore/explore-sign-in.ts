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

// The note stays in this tab, so a link cannot make anyone join the hall.
function rememberReturn() {
  try {
    sessionStorage.setItem(RETURN_KEY, String(Date.now()));
  } catch {
    // Without storage the person joins with one more click.
  }
}

function takeReturn() {
  try {
    const startedAt = Number(sessionStorage.getItem(RETURN_KEY) ?? NaN);
    sessionStorage.removeItem(RETURN_KEY);
    const age = Date.now() - startedAt;
    return age >= 0 && age < RETURN_WINDOW_MS;
  } catch {
    return false;
  }
}

export const hallSignIn: HallSignIn = {
  isOver,
  start(href) {
    rememberReturn();
    window.location.assign(href);
  },
  takeReturn,
};
