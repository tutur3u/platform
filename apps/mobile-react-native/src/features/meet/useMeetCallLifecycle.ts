import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { MeetCallConnectionState } from './callTypes';

type MediaTrack = 'mic' | 'camera' | 'screen';
type SetMedia = (enabled: boolean) => void | Promise<void>;
type MediaSetters = Partial<Record<MediaTrack, SetMedia>>;
type MediaFlags = Record<MediaTrack, boolean>;

const MEDIA_TRACKS: readonly MediaTrack[] = ['mic', 'camera', 'screen'];

/** A failed stop never blocks the other tracks. */
function stopTrack(setMedia: SetMedia | undefined): void {
  try {
    void Promise.resolve(setMedia?.(false)).catch(() => undefined);
  } catch {
    // The other tracks still have to stop.
  }
}

export interface UseMeetCallLifecycleOptions {
  scopeKey: string;
  isAdmittedActive: boolean;
  connectionState: MeetCallConnectionState;
  canShareScreen?: boolean;
  micEnabled: boolean;
  cameraEnabled: boolean;
  screenShareEnabled: boolean;
  onSetMicrophone?: (enabled: boolean) => void | Promise<void>;
  onSetCamera?: (enabled: boolean) => void | Promise<void>;
  onSetScreenShare?: (enabled: boolean) => void | Promise<void>;
  onResetState: (options: { scopeChanged: boolean }) => void;
}

/**
 * Coordinates scopeKey changes, leaving `admitted`, terminal connection errors,
 * closing the screen, stop-once media teardown, disconnect/revoked-permission
 * screen-share stop, camera/screen mutual exclusion, single in-flight start per
 * track, and AppState observation without ever auto-starting media.
 * Meetings keep running in the background and during transient page reloads
 * while the connection stays open.
 */
export function useMeetCallLifecycle({
  scopeKey,
  isAdmittedActive,
  connectionState,
  canShareScreen = false,
  micEnabled,
  cameraEnabled,
  screenShareEnabled,
  onSetMicrophone,
  onSetCamera,
  onSetScreenShare,
  onResetState,
}: UseMeetCallLifecycleOptions): {
  epochRef: React.MutableRefObject<number>;
  pendingTracks: Readonly<MediaFlags>;
  setMedia: (track: MediaTrack, enabled: boolean) => Promise<void>;
} {
  const setters: MediaSetters = {
    mic: onSetMicrophone,
    camera: onSetCamera,
    screen: onSetScreenShare,
  };
  const settersRef = useRef(setters);
  const mountedRef = useRef(true);
  const epochRef = useRef(0);
  const visualVersionRef = useRef(0);
  const trackVersionRef = useRef<Record<MediaTrack, number>>({
    mic: 0,
    camera: 0,
    screen: 0,
  });

  const isSessionAlive = isAdmittedActive && connectionState !== 'error';

  const wasSessionAliveRef = useRef(isSessionAlive);
  const wasAdmittedRef = useRef(isAdmittedActive);
  const prevScopeRef = useRef(scopeKey);
  const prevConnectionRef = useRef(connectionState);
  const prevCanShareRef = useRef(canShareScreen);
  const lastActiveMediaRef = useRef<MediaFlags>({
    mic: micEnabled,
    camera: cameraEnabled,
    screen: screenShareEnabled,
  });
  const pendingStartRef = useRef<MediaFlags>({
    mic: false,
    camera: false,
    screen: false,
  });
  const [pendingTracks, setPendingTracks] = useState<MediaFlags>({
    mic: false,
    camera: false,
    screen: false,
  });
  const stoppedForSessionRef = useRef<MediaFlags>({
    mic: false,
    camera: false,
    screen: false,
  });
  const stoppedScreenOnDisconnectRef = useRef(false);
  const isForegroundRef = useRef(AppState.currentState === 'active');

  const setTrackPending = useCallback((track: MediaTrack, value: boolean) => {
    pendingStartRef.current[track] = value;
    if (mountedRef.current) {
      setPendingTracks((prev) =>
        prev[track] === value ? prev : { ...prev, [track]: value }
      );
    }
  }, []);

  const clearAllPending = useCallback(() => {
    pendingStartRef.current = { mic: false, camera: false, screen: false };
    if (mountedRef.current) {
      setPendingTracks((prev) =>
        prev.mic || prev.camera || prev.screen
          ? { mic: false, camera: false, screen: false }
          : prev
      );
    }
  }, []);

  // Track foreground state just like Flutter; meetings stay active in background and never auto-start on resume.
  useEffect(() => {
    if (typeof AppState.addEventListener !== 'function') return undefined;
    const sub = AppState.addEventListener('change', (nextState) => {
      isForegroundRef.current = nextState === 'active';
    });
    return () => {
      sub.remove();
    };
  }, []);

  useEffect(() => {
    const scopeChanged = prevScopeRef.current !== scopeKey;
    const leavingAdmitted = wasAdmittedRef.current && !isAdmittedActive;
    const sessionFailed =
      wasSessionAliveRef.current &&
      isAdmittedActive &&
      connectionState === 'error';

    if (
      (wasSessionAliveRef.current || wasAdmittedRef.current) &&
      (leavingAdmitted || scopeChanged || sessionFailed)
    ) {
      const stopWith = scopeChanged ? settersRef.current : setters;
      const nowActive: MediaFlags = {
        mic: micEnabled,
        camera: cameraEnabled,
        screen: screenShareEnabled,
      };
      visualVersionRef.current += 1;
      for (const track of MEDIA_TRACKS) {
        trackVersionRef.current[track] += 1;
        const active =
          lastActiveMediaRef.current[track] ||
          pendingStartRef.current[track] ||
          (!scopeChanged && nowActive[track]);
        if (!active || stoppedForSessionRef.current[track]) continue;
        stoppedForSessionRef.current[track] = true;
        stopTrack(stopWith[track]);
      }
      clearAllPending();
      epochRef.current += 1;
    }

    if (scopeChanged || leavingAdmitted) {
      prevScopeRef.current = scopeKey;
      stoppedScreenOnDisconnectRef.current = false;
      onResetState({ scopeChanged });
    }

    if (isSessionAlive) {
      if (!wasSessionAliveRef.current || scopeChanged) {
        stoppedForSessionRef.current = {
          mic: false,
          camera: false,
          screen: false,
        };
      }
      lastActiveMediaRef.current = {
        mic: micEnabled,
        camera: cameraEnabled,
        screen: screenShareEnabled,
      };
    }

    wasSessionAliveRef.current = isSessionAlive;
    wasAdmittedRef.current = isAdmittedActive;
    settersRef.current = setters;
  });

  // Closing the screen ends the call, so nothing stays on.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      epochRef.current += 1;
      visualVersionRef.current += 1;
      if (!wasSessionAliveRef.current && !wasAdmittedRef.current) return;
      for (const track of MEDIA_TRACKS) {
        trackVersionRef.current[track] += 1;
        if (
          (lastActiveMediaRef.current[track] ||
            pendingStartRef.current[track]) &&
          !stoppedForSessionRef.current[track]
        ) {
          stoppedForSessionRef.current[track] = true;
          stopTrack(settersRef.current[track]);
        }
      }
    };
  }, []);

  // Stop active/pending screen share on reconnecting or when canShareScreen is revoked.
  useEffect(() => {
    const prevConn = prevConnectionRef.current;
    const prevCanShare = prevCanShareRef.current;
    prevConnectionRef.current = connectionState;
    prevCanShareRef.current = canShareScreen;
    if (!isSessionAlive) return;

    const screenActiveOrPending =
      screenShareEnabled || pendingStartRef.current.screen;
    const enteredReconnect =
      connectionState === 'reconnecting' && prevConn !== 'reconnecting';
    const revokedShare = prevCanShare && !canShareScreen;

    if (
      (enteredReconnect || revokedShare) &&
      screenActiveOrPending &&
      !stoppedScreenOnDisconnectRef.current
    ) {
      stoppedScreenOnDisconnectRef.current = true;
      visualVersionRef.current += 1;
      trackVersionRef.current.screen += 1;
      setTrackPending('screen', false);
      stopTrack(onSetScreenShare);
    } else if (connectionState === 'open' && canShareScreen) {
      stoppedScreenOnDisconnectRef.current = false;
    }
  }, [
    canShareScreen,
    connectionState,
    isSessionAlive,
    onSetScreenShare,
    screenShareEnabled,
    setTrackPending,
  ]);

  const setMedia = useCallback(
    async (track: MediaTrack, enabled: boolean) => {
      const setter = settersRef.current[track];
      if (!setter) return;

      if (!enabled) {
        trackVersionRef.current[track] += 1;
        if (track === 'camera' || track === 'screen') {
          visualVersionRef.current += 1;
        }
        setTrackPending(track, false);
        await setter(false);
        return;
      }

      // At most one in-flight start per track.
      if (pendingStartRef.current[track]) return;

      const epoch = epochRef.current;
      const trackVersion = ++trackVersionRef.current[track];
      const visualVersion =
        track === 'camera' || track === 'screen'
          ? ++visualVersionRef.current
          : visualVersionRef.current;

      setTrackPending(track, true);

      // Camera and screen sharing never run together: stop any active or pending conflicting track first.
      const conflictTrack: MediaTrack | null =
        track === 'camera' ? 'screen' : track === 'screen' ? 'camera' : null;
      if (conflictTrack) {
        trackVersionRef.current[conflictTrack] += 1;
        const conflictActive =
          lastActiveMediaRef.current[conflictTrack] ||
          pendingStartRef.current[conflictTrack];
        if (conflictActive) {
          setTrackPending(conflictTrack, false);
          try {
            await settersRef.current[conflictTrack]?.(false);
          } catch (error) {
            if (trackVersionRef.current[track] === trackVersion) {
              setTrackPending(track, false);
            }
            throw error;
          }
        }
      }

      const isSuperseded = () =>
        epochRef.current !== epoch ||
        trackVersionRef.current[track] !== trackVersion ||
        ((track === 'camera' || track === 'screen') &&
          visualVersionRef.current !== visualVersion);

      if (isSuperseded()) {
        if (trackVersionRef.current[track] === trackVersion) {
          setTrackPending(track, false);
        }
        return;
      }

      try {
        await setter(true);
        if (isSuperseded()) {
          if (trackVersionRef.current[track] === trackVersion) {
            setTrackPending(track, false);
          }
          // Finished too late: stop immediately.
          stopTrack(setter);
          return;
        }
        setTrackPending(track, false);
      } catch (error) {
        if (trackVersionRef.current[track] === trackVersion) {
          setTrackPending(track, false);
        }
        throw error;
      }
    },
    [setTrackPending]
  );

  return { epochRef, pendingTracks, setMedia };
}
