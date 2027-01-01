import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { SignInHoldContext } from './signInHold';

export const RELOAD_EVERY_MS = 60_000;

export interface ReloadOptions {
  /**
   * Only when it opens and comes back to the front, not every minute. It may
   * change while the screen is open.
   */
  readonly onlyOnReturn?: boolean;
  /**
   * For what costs a lot to load: true while a return to the front needs no
   * load yet.
   */
  readonly fresh?: () => boolean;
  /** True where opening the screen has already loaded it. */
  readonly loaded?: boolean;
  /** No reload by itself, for instance while a form is open over the list. */
  readonly paused?: boolean;
}

/**
 * Keeps a screen up to date with changes made elsewhere. It calls `load` when
 * the screen opens, when the app comes back from the background and once a
 * minute while it is in front. `refresh` is for pull to refresh, and `refreshing` is true
 * only for that. Two loads never run at once. After the server refused the
 * session, only a screen that opens loads by itself, and only once.
 *
 * `load` handles its own failures and may be another function on every render.
 * It must not touch text that is being typed: keep that apart from what the
 * server said.
 */
export function useReload(
  load: () => Promise<unknown>,
  {
    onlyOnReturn = false,
    fresh,
    loaded = false,
    paused = false,
  }: ReloadOptions = {}
): { readonly refreshing: boolean; readonly refresh: () => void } {
  const { refused } = useContext(SignInHoldContext);
  const now = { load, fresh, paused, refused, onlyOnReturn };
  const latest = useRef(now);
  latest.current = now;
  const running = useRef<Promise<void> | null>(null);
  const started = useRef(loaded);
  const mounted = useRef(true);
  const [refreshing, setRefreshing] = useState(false);

  const run = useCallback((): Promise<void> => {
    started.current = true;
    running.current ??= latest.current
      .load()
      .then(
        () => undefined,
        () => undefined
      )
      .finally(() => {
        running.current = null;
      });
    return running.current;
  }, []);

  useEffect(() => {
    mounted.current = true;
    let timer: ReturnType<typeof setInterval> | undefined;
    const byItself = () => {
      const { paused: waits, refused: over } = latest.current;
      if (!waits && !(over && started.current)) void run();
    };
    const wait = () => {
      clearInterval(timer);
      timer = setInterval(() => {
        if (!latest.current.onlyOnReturn) byItself();
      }, RELOAD_EVERY_MS);
    };
    let away = AppState.currentState === 'background';
    if (!away) {
      if (!loaded) byItself();
      wait();
    }
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        away = true;
        clearInterval(timer);
      } else if (state === 'active' && away) {
        // Without `away`, closing the control centre would count as well.
        away = false;
        if (!latest.current.fresh?.()) byItself();
        wait();
      }
    });
    return () => {
      mounted.current = false;
      clearInterval(timer);
      subscription.remove();
    };
    // `loaded` counts at the first render only.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [run]);

  const refresh = useCallback(() => {
    setRefreshing(true);
    void run().then(() => {
      if (mounted.current) setRefreshing(false);
    });
  }, [run]);

  return { refreshing, refresh };
}
