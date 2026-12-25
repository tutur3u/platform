import type { Lumen } from '../lumen/lumen.ts';
import type { Takeover } from './takeover.ts';

export type BringHost = {
  lumen: Lumen;
  takeover: Takeover;
  /** Why this app may keep no data now. Null only after a clear yes. */
  refused(): Promise<string | null>;
  /** The person has chosen to copy, so nothing else asks how to start. */
  chosen(): void;
  /** Opens Lumen in the window, or shows its page if it is there already. */
  show(): void;
};

/**
 * Brings the data of the separate Lumen here: after a click there, at the start
 * of this app, or from the menu. After a click, Lumen's page asks when it opens.
 */
export function createBring(host: BringHost) {
  const { lumen, takeover } = host;
  let isBringing = false;
  /** Lumen asks by itself while it starts. */
  const isStarting = () => lumen.state === 'starting';

  /** False: the person wants to stay in Lumen. */
  const close = async (): Promise<boolean> => {
    if (lumen.state === 'open' && !(await lumen.mayClose())) return false;
    await lumen.close();
    return true;
  };

  return async (from: 'click' | 'start' | 'menu'): Promise<void> => {
    if (isBringing || isStarting()) return;
    isBringing = true;
    try {
      // This looks at Lumen's folder, which may not be readable.
      const { isExpected } = takeover;
      if (!isExpected && from === 'click') return;
      // A page that says why Lumen is not open has to come back as well.
      const wasThere = lumen.state === 'open' || lumen.state === 'failed';
      // Lumen's own page says what is wrong, but only to somebody who asked. A
      // click in Lumen stays open for the next start, so it says that only once,
      // and never closes the samples that are open instead.
      if ((await host.refused()) !== null) {
        const isNews = isExpected && lumen.state === 'closed';
        if (from === 'menu' || isNews) host.show();
        return;
      }
      // It may have been opened during that check, with its question on the screen.
      if (isStarting()) return;
      if (!(await close())) return;
      const isWanted = isExpected || (await takeover.offer(from === 'menu'));
      if (isWanted) {
        // Lumen may have been opened while the question was there.
        if (!(await close())) return;
        host.chosen();
      } else if (!wasThere) return;
      host.show();
    } catch {
      console.warn('[takeover] The question about Lumen could not be asked');
    } finally {
      isBringing = false;
    }
  };
}
