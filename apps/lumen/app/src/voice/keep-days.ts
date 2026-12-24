import { KeptSounds } from './kept-sounds';

const LOOK_MS = 6 * 3_600_000;

/**
 * A project opens only when somebody uses it, but its recordings must go on their day all the same. Looks at every
 * project now and then, and deletes only what that project's own choice says.
 */
export function watchKeepDays(folders: () => string[]) {
  const look = () => {
    for (const folder of folders()) {
      try {
        // It looks when it is made. Nothing is played here, so it needs no key.
        new KeptSounds(folder, { find: async () => undefined }).close();
      } catch {
        // The next look tries again.
      }
    }
  };
  look();
  const timer = setInterval(look, LOOK_MS);
  timer.unref();
  return () => clearInterval(timer);
}
