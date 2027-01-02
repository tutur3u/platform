import type { Page } from '../pages/bridge.ts';

/** How long the browser may take to ask after the app has said yes. */
const ASK_MS = 5_000;
/** The page has to close it this soon once it may not listen any more. */
export const CLOSE_MS = 1_000;

/**
 * The microphone for the pages of this app. One press in Chat allows one
 * opening. Nothing else gets it, and it never opens by itself.
 */
export function createMicrophone(clock = Date.now) {
  let allowed: { page: Page; until: number } | null = null;
  let open: Page | null = null;
  return {
    /** After a press, and after macOS has said yes. */
    allow(page: Page) {
      allowed = { page, until: clock() + ASK_MS };
    },
    /** The browser asks for it. This uses up the yes. */
    take(): boolean {
      const one = allowed;
      allowed = null;
      if (!one || clock() > one.until || !one.page.isCurrent()) return false;
      open = one.page;
      return true;
    },
    /** No new opening from now on. One that is open stays until it is closed. */
    refuse() {
      allowed = null;
    },
    /** Someone may listen now, or is about to. */
    isWanted: () => allowed !== null || open !== null,
    isOn: () => open !== null,
    /** The page says that it has closed it, or its document is gone. */
    closed() {
      allowed = null;
      open = null;
    },
  };
}
export const microphone = createMicrophone();
