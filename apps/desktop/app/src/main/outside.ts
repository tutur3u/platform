import { type BaseWindow, dialog, shell, type WebContents } from 'electron';
import { openInSystemBrowser } from './computer.ts';
import { BROWSER_SIGN_IN_READY } from './config.ts';
import { whileOpen } from './lock/state.ts';
import { PENDING_LOGIN_TTL_MS, type PendingLogin } from './oauth.ts';
import { suggestEmail } from './questions.ts';
import type { Strings } from './strings.ts';
import {
  blockCode,
  decideWindowOpen,
  type NavigationDecision,
} from './url-policy.ts';

/** What becomes of a new window that a page asks for, or a frame in it. */
export const decidePopup = (
  contents: WebContents,
  url: string,
  referrerUrl: string
): NavigationDecision =>
  decideWindowOpen({
    url,
    referrerUrl,
    frameOrigins: contents.mainFrame.framesInSubtree.map(
      (frame) => frame.origin
    ),
  });

/** What becomes of a link that may not open in the window. False: it may. */
export function openOutside(
  decision: NavigationDecision,
  from: {
    window: BaseWindow;
    text: Strings;
    pendingLogin: PendingLogin;
    /** The page starts again, so that its form can be used. */
    refresh(): unknown;
    currentLogin?(): boolean;
  }
): boolean {
  if (decision.action === 'allow') return false;
  if (decision.action === 'external') openInSystemBrowser(decision.url);
  else if (decision.action === 'oauth' && !BROWSER_SIGN_IN_READY)
    suggestEmail(from.window, from.text, from.refresh);
  else if (decision.action === 'oauth') {
    const { pendingLogin, window, text, refresh } = from;
    if (!from.currentLogin) return true;
    const attempt = pendingLogin.start(
      decision.handoff.completionUrl,
      Date.now(),
      from.currentLogin
    );
    if (!attempt) return true;
    const cancel = () => pendingLogin.cancel(attempt);
    const timer = setTimeout(cancel, PENDING_LOGIN_TTL_MS);
    attempt.addEventListener('abort', () => clearTimeout(timer), {
      once: true,
    });
    // Reset the form even if the browser tab closes without a callback.
    refresh();
    void whileOpen(async (lock) => {
      lock.addEventListener('abort', cancel, { once: true });
      const waiting = dialog.showMessageBox(window, {
        message: text.browserWaiting,
        buttons: [text.linkStay],
        cancelId: 0,
        signal: attempt,
      });
      void shell.openExternal(decision.handoff.browserUrl).catch(cancel);
      await waiting;
    }, undefined).then(cancel, cancel);
  } else console.warn(`[navigation] Blocked: ${blockCode(decision.reason)}`);
  return true;
}
