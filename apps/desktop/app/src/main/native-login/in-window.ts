import { net } from 'electron';
import { account } from '../active-account.ts';
import type { Curtain } from '../lock/curtain.ts';
import { offeredWays, type Way } from './browser.ts';
import { isCheckThere } from './check-there.ts';
import { loginForm } from './form.ts';
import { HAS_OWN_LOGIN } from './on.ts';
import { showLogin } from './panel.ts';

type Options = {
  curtain: Curtain;
  language: 'en' | 'vi';
  /** Back to what has the keyboard once the form has gone. */
  focus(): void;
  /** Goes on with the sign-in page of our website. */
  website(): void;
};

/** The app's own form in one window: at most one, over all of its page. */
export function ownLogin({ curtain, language, focus, website }: Options) {
  const form = HAS_OWN_LOGIN ? loginForm(language) : null;
  let shown: ReturnType<typeof showLogin> | null = null;
  /** While the website is asked for its check, before the form is there. */
  let asking: AbortController | null = null;
  const show = (page: string, ways: readonly Way[]) => {
    shown = showLogin(
      ...([curtain.stage, curtain.window, page, language, ways] as const),
      {
        async accept(finished, signal) {
          const isTaken = await account.takeSignIn(finished, signal);
          // As after a sign-in there: its page comes, and knows the person.
          if (isTaken) website();
          return isTaken;
        },
        website,
      },
      () => {
        shown = null;
        if (!curtain.window.isDestroyed()) focus();
      }
    );
  };
  return {
    /** False in a version without the form. It signs in on our website. */
    isThere: form !== null,
    get isOpen(): boolean {
      return shown !== null;
    },
    /** The form, or the website's sign-in while that has no check for people. */
    async open(): Promise<void> {
      if (!form || shown || asking) return;
      const mine = new AbortController();
      asking = mine;
      const [isThere, ways] = await Promise.all([
        isCheckThere(language, mine.signal),
        offeredWays(mine.signal, net as never),
      ]);
      if (asking === mine) asking = null;
      if (mine.signal.aborted || curtain.window.isDestroyed()) return;
      if (isThere) show(form, ways);
      else website();
    },
    close(): void {
      asking?.abort();
      asking = null;
      shown?.close();
    },
    focus: () => shown?.focus(),
  };
}
