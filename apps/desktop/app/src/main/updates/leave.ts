import type { Channel } from '../../shared/news/entries.ts';
import { HEAR_MS } from './opened.ts';

const TRY_MS = 5_000;

export type LeaveHost = {
  /** Runs `then` once the window of that app is there. */
  hear(channel: Channel, then: () => void): () => void;
  /** Nothing that a quit would end is under way. */
  isFree(): Promise<boolean>;
  /** True as long as nobody has used this app since. */
  checkpoint(): () => boolean;
  /** Asks about unsaved text by itself. False: not now. */
  quit(): boolean;
};

export type Leave = {
  /** Before the other app opens. The answer calls it off. */
  expect(to: Channel): () => void;
  /** Another choice begins, so an earlier one counts no longer. */
  forget(): void;
};

/**
 * This app quits once the one that the person opened from here has said that
 * its window is there. An older version never says so, and one that doesn't
 * open can't, so this app stays. It also stays for whoever comes back to it.
 * While something is under way, it waits.
 */
export function createLeave(host: LeaveHost): Leave {
  let end = () => {};
  return {
    forget: () => end(),
    expect(to) {
      end();
      let isOver = false;
      let timer: NodeJS.Timeout | undefined;
      const stop = () => {
        isOver = true;
        clearTimeout(timer);
        deafen();
      };
      const attempt = async (untouched: () => boolean) => {
        const isFree = await host.isFree().catch(() => false);
        if (isOver) return;
        if (!untouched() || (isFree && host.quit())) return stop();
        timer = setTimeout(() => void attempt(untouched), TRY_MS);
        timer.unref();
      };
      let isHeard = false;
      const deafen = host.hear(to, () => {
        if (isOver || isHeard) return;
        isHeard = true;
        clearTimeout(timer);
        void attempt(host.checkpoint());
      });
      timer = setTimeout(stop, HEAR_MS);
      timer.unref();
      end = stop;
      return stop;
    },
  };
}
