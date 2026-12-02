'use client';

import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

/** Ends what an activity is running now: an open poll or attempt. */
export type ActivityStop = () => Promise<unknown>;
/** Closes an activity for the room; settles false when the room declines. */
export type CloseForEveryone = (activityId: string) => void | Promise<boolean>;

type Controls = {
  register: (
    activityId: string,
    stop: ActivityStop,
    offered: boolean
  ) => () => void;
  stopAndClose: (activityId: string, title: string) => Promise<void>;
};

const ControlsContext = createContext<Controls | null>(null);
const OfferedContext = createContext<Readonly<Record<string, true>>>({});
const PendingContext = createContext<Readonly<Record<string, true>>>({});
const ScopeContext = createContext<string | null>(null);

/**
 * Collects the stops of running activities on the stage and runs "Stop and
 * close for everyone". The run lives here, not in a pane's menu, so it keeps
 * the activity it was chosen for and stays guarded while the pane switches,
 * remounts or closes. The close after the stop uses the room as it is then.
 */
export function ActivityStopProvider({
  children,
  onCloseForEveryone,
}: {
  children: ReactNode;
  onCloseForEveryone?: CloseForEveryone;
}) {
  const t = useTranslations('meet.call.stage_layout');
  const [offered, setOffered] = useState<Readonly<Record<string, true>>>({});
  const [pending, setPending] = useState<Readonly<Record<string, true>>>({});
  const stopsRef = useRef<Record<string, ActivityStop>>({});
  const pendingRef = useRef(new Set<string>());
  const latest = useRef({ onCloseForEveryone, t });
  useLayoutEffect(() => {
    latest.current = { onCloseForEveryone, t };
  });
  // A stop that settles after the stage has gone (the call ended or the
  // person left) closes nothing and reports nothing.
  const mounted = useRef(true);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const controls = useMemo<Controls>(
    () => ({
      register: (activityId, stop, offer) => {
        stopsRef.current[activityId] = stop;
        setOffered(({ [activityId]: _was, ...rest }) =>
          offer ? { ...rest, [activityId]: true } : rest
        );
        return () => {
          if (stopsRef.current[activityId] !== stop) return;
          delete stopsRef.current[activityId];
          setOffered(({ [activityId]: _was, ...rest }) => rest);
        };
      },
      stopAndClose: async (activityId, title) => {
        if (pendingRef.current.has(activityId)) return;
        pendingRef.current.add(activityId);
        setPending((current) => ({ ...current, [activityId]: true }));
        try {
          const stop = stopsRef.current[activityId];
          try {
            if (stop) await stop();
          } catch {
            if (mounted.current)
              toast.error(latest.current.t('stop_failed', { title }));
            return;
          }
          if (!mounted.current) return;
          const accepted =
            await latest.current.onCloseForEveryone?.(activityId);
          if (accepted === false && mounted.current)
            toast.error(latest.current.t('close_failed', { title }));
        } finally {
          pendingRef.current.delete(activityId);
          if (mounted.current)
            setPending(({ [activityId]: _done, ...rest }) => rest);
        }
      },
    }),
    []
  );
  return (
    <ControlsContext.Provider value={controls}>
      <OfferedContext.Provider value={offered}>
        <PendingContext.Provider value={pending}>
          {children}
        </PendingContext.Provider>
      </OfferedContext.Provider>
    </ControlsContext.Provider>
  );
}

/** Names the activity whose panel renders inside, for `useActivityStop`. */
export function ActivityStopScope({
  activityId,
  children,
}: {
  activityId: string;
  children: ReactNode;
}) {
  return (
    <ScopeContext.Provider value={activityId}>{children}</ScopeContext.Provider>
  );
}

/**
 * "Stop and close for everyone" for one activity: `stopAndClose` is offered
 * while it runs something, and `stopping` is true while a stop chosen for it
 * has not settled. `closeAlone` is the close for someone alone in the call:
 * it runs whatever stop the activity has registered when it is chosen, so an
 * action started a moment before still ends first.
 */
export function useActivityStopControl(activityId: string, title: string) {
  const controls = useContext(ControlsContext);
  const offered = !!useContext(OfferedContext)[activityId];
  const stopping = !!useContext(PendingContext)[activityId];
  const run = useCallback(
    () => void controls?.stopAndClose(activityId, title),
    [controls, activityId, title]
  );
  return {
    stopping,
    stopAndClose: controls && (offered || stopping) ? run : undefined,
    closeAlone: controls ? run : undefined,
  };
}

/**
 * Whether a stop-and-close chosen for the activity rendering inside is still
 * running: from the stop through the close that follows it.
 */
export function useActivityStopPending() {
  const activityId = useContext(ScopeContext);
  const pending = useContext(PendingContext);
  return activityId ? !!pending[activityId] : false;
}

/**
 * Offers `stop` to the pane's close menu while `running` is true. Only
 * people who may run the activity should pass `running`. With `standby`, the
 * stop stays registered while nothing runs, for a close by someone alone in
 * the call; it should then return at once when there is nothing to end.
 */
export function useActivityStop(
  running: boolean,
  stop: ActivityStop,
  { standby = false }: { standby?: boolean } = {}
) {
  const activityId = useContext(ScopeContext);
  const controls = useContext(ControlsContext);
  const latest = useRef(stop);
  latest.current = stop;
  const stable = useCallback<ActivityStop>(() => latest.current(), []);
  useEffect(() => {
    if (!(running || standby) || !activityId || !controls) return;
    return controls.register(activityId, stable, running);
  }, [running, standby, activityId, controls, stable]);
}
