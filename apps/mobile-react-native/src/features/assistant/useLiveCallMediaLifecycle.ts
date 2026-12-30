import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getMessages, type Locale } from '../../l10n';
import type { ScreenStatus } from '../../ui';
import { subscribeAppStateHidden, type SubscribeAppHidden } from './appHidden';
import type {
  AssistantLiveCallPhase,
  AssistantLiveConnectionStatus,
} from './callTypes';
import { isLiveCallPhaseActive } from './callTypes';

type MediaTrack = 'mic' | 'camera' | 'screen';

interface MediaCallbacks {
  readonly stopMic?: () => void | Promise<void>;
  readonly stopCamera?: () => void | Promise<void>;
  readonly stopScreen?: () => void | Promise<void>;
}

interface MediaFlags {
  mic: boolean;
  camera: boolean;
  screen: boolean;
}

interface TrackVersions {
  mic: number;
  camera: number;
  screen: number;
}

function stopHandler(
  track: MediaTrack,
  callbacks: MediaCallbacks
): (() => void | Promise<void>) | undefined {
  if (track === 'mic') return callbacks.stopMic;
  if (track === 'camera') return callbacks.stopCamera;
  return callbacks.stopScreen;
}

function dispatchStopTrack(
  track: MediaTrack,
  active: MediaFlags,
  pending: MediaFlags,
  dispatched: MediaFlags,
  callbacks: MediaCallbacks,
  onFailed?: () => void
): Promise<boolean> {
  const shouldStop = (active[track] || pending[track]) && !dispatched[track];
  if (!shouldStop) return Promise.resolve(true);

  dispatched[track] = true;
  pending[track] = false;

  const handler = stopHandler(track, callbacks);
  if (!handler) return Promise.resolve(true);
  // A failed stop never blocks the other tracks, and the next tap tries again.
  const failed = () => {
    dispatched[track] = false;
    onFailed?.();
    return false;
  };
  try {
    return Promise.resolve(handler()).then(() => true, failed);
  } catch {
    return Promise.resolve(failed());
  }
}

function stopAllTracks(
  active: MediaFlags,
  pending: MediaFlags,
  dispatched: MediaFlags,
  callbacks: MediaCallbacks
): void {
  for (const track of ['screen', 'mic', 'camera'] as const) {
    void dispatchStopTrack(track, active, pending, dispatched, callbacks);
  }
}

export interface UseLiveCallMediaLifecycleOptions {
  readonly subscribeAppHidden?: SubscribeAppHidden;
  readonly scopeKey: string;
  readonly conversationId: string | null;
  readonly screenStatus: ScreenStatus;
  readonly connectionStatus: AssistantLiveConnectionStatus;
  readonly phase: AssistantLiveCallPhase;
  readonly offline: boolean;
  readonly locale: Locale;
  readonly isMicrophoneActive: boolean;
  readonly isCameraActive: boolean;
  readonly isScreenActive: boolean;
  readonly screenShareRequiresMicrophone: boolean;
  readonly blocked: boolean;
  readonly onStartMicrophone?: () => void | Promise<void>;
  readonly onStopMicrophone?: () => void | Promise<void>;
  readonly onStartCamera?: () => void | Promise<void>;
  readonly onStopCamera?: () => void | Promise<void>;
  readonly onStartScreenShare?: () => void | Promise<void>;
  readonly onStopScreenShare?: () => void | Promise<void>;
  readonly onEndCall?: () => void | Promise<void>;
  readonly onCallAgain?: () => void | Promise<void>;
  readonly onRetry?: () => void | Promise<void>;
  readonly onScopeReset?: () => void;
  readonly onTerminalReset?: (clearAllOverlays: boolean) => void;
}

/**
 * Single owner for Mira Live call media start/stop guarantees.
 * Mount once in the host Assistant shell above both in-chat Live views and
 * full-screen `AssistantLiveCallScreen` so closing the full screen does not
 * end the call.
 * - Mic, camera, and screen sharing start only after explicit user taps.
 * - Camera and screen sharing never run together; each track has at most one
 *   start at a time, and any start finishing too late is stopped at once.
 * - Stopping an active or starting track is always allowed regardless of
 *   connection status or permissions.
 * - Reconnecting stops screen sharing.
 * - Moving the app to `background` ends the call and stops all media once
 *   (`inactive` alone does not).
 * - Ending, host unmount, scope/conversation switches, and terminal errors
 *   stop every active or starting track once.
 */
export function useLiveCallMediaLifecycle({
  subscribeAppHidden = subscribeAppStateHidden,
  scopeKey,
  conversationId,
  screenStatus,
  connectionStatus,
  phase,
  offline,
  locale,
  isMicrophoneActive,
  isCameraActive,
  isScreenActive,
  screenShareRequiresMicrophone,
  blocked,
  onStartMicrophone,
  onStopMicrophone,
  onStartCamera,
  onStopCamera,
  onStartScreenShare,
  onStopScreenShare,
  onEndCall,
  onCallAgain,
  onRetry,
  onScopeReset,
  onTerminalReset,
}: UseLiveCallMediaLifecycleOptions) {
  const m = getMessages(locale);
  const isNoPermission = screenStatus === 'no-permission';
  const isConnected = phase === 'connected';
  const phaseActive = isLiveCallPhaseActive(phase);

  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingTracks, setPendingTracks] = useState<MediaFlags>({
    mic: false,
    camera: false,
    screen: false,
  });

  const mountedRef = useRef(true);
  const epochRef = useRef(0);
  const visualVersionRef = useRef(0);
  const trackVersionRef = useRef<TrackVersions>({
    mic: 0,
    camera: 0,
    screen: 0,
  });
  const endDispatchedRef = useRef(false);
  const pendingStartRef = useRef<MediaFlags>({
    mic: false,
    camera: false,
    screen: false,
  });
  const stopDispatchedRef = useRef<MediaFlags>({
    mic: false,
    camera: false,
    screen: false,
  });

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

  const currentActive = useMemo<MediaFlags>(
    () => ({
      mic: isMicrophoneActive,
      camera: isCameraActive,
      screen: isScreenActive,
    }),
    [isCameraActive, isMicrophoneActive, isScreenActive]
  );

  const currentCallbacks = useMemo<MediaCallbacks>(
    () => ({
      stopMic: onStopMicrophone,
      stopCamera: onStopCamera,
      stopScreen: onStopScreenShare,
    }),
    [onStopCamera, onStopMicrophone, onStopScreenShare]
  );

  const committedRef = useRef({
    scopeKey,
    conversationId,
    phaseActive,
    active: currentActive,
    callbacks: currentCallbacks,
    onEndCall,
    onTerminalReset,
  });

  const stopAllMediaOnce = useCallback(
    (activeOverride?: MediaFlags, callbacksOverride?: MediaCallbacks) => {
      visualVersionRef.current += 1;
      trackVersionRef.current.mic += 1;
      trackVersionRef.current.camera += 1;
      trackVersionRef.current.screen += 1;
      stopAllTracks(
        activeOverride ?? currentActive,
        pendingStartRef.current,
        stopDispatchedRef.current,
        callbacksOverride ?? currentCallbacks
      );
      clearAllPending();
    },
    [clearAllPending, currentActive, currentCallbacks]
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      epochRef.current += 1;
      visualVersionRef.current += 1;
      trackVersionRef.current.mic += 1;
      trackVersionRef.current.camera += 1;
      trackVersionRef.current.screen += 1;
      const latest = committedRef.current;
      stopAllTracks(
        latest.active,
        pendingStartRef.current,
        stopDispatchedRef.current,
        latest.callbacks
      );
    };
  }, []);

  useEffect(() => {
    return subscribeAppHidden(() => {
      const latest = committedRef.current;
      const hasMedia =
        latest.active.mic ||
        latest.active.camera ||
        latest.active.screen ||
        pendingStartRef.current.mic ||
        pendingStartRef.current.camera ||
        pendingStartRef.current.screen;
      if (!latest.phaseActive && !hasMedia) return;

      epochRef.current += 1;
      stopAllMediaOnce(latest.active, latest.callbacks);
      latest.onTerminalReset?.(false);

      if (latest.phaseActive && !endDispatchedRef.current && latest.onEndCall) {
        endDispatchedRef.current = true;
        try {
          void Promise.resolve(latest.onEndCall()).catch(() => undefined);
        } catch {
          // Best-effort disconnect on app backgrounding.
        }
      }
    });
  }, [stopAllMediaOnce, subscribeAppHidden]);

  useEffect(() => {
    const prev = committedRef.current;
    if (prev.scopeKey === scopeKey && prev.conversationId === conversationId) {
      return;
    }

    epochRef.current += 1;
    endDispatchedRef.current = false;
    stopAllMediaOnce(prev.active, prev.callbacks);

    stopDispatchedRef.current = {
      mic: isMicrophoneActive ? stopDispatchedRef.current.mic : false,
      camera: isCameraActive ? stopDispatchedRef.current.camera : false,
      screen: isScreenActive ? stopDispatchedRef.current.screen : false,
    };

    setActionError(null);
    onScopeReset?.();
  }, [
    conversationId,
    isCameraActive,
    isMicrophoneActive,
    isScreenActive,
    onScopeReset,
    scopeKey,
    stopAllMediaOnce,
  ]);

  useEffect(() => {
    if (connectionStatus === 'reconnecting') {
      if (isScreenActive || pendingStartRef.current.screen) {
        visualVersionRef.current += 1;
        trackVersionRef.current.screen += 1;
        void dispatchStopTrack(
          'screen',
          currentActive,
          pendingStartRef.current,
          stopDispatchedRef.current,
          currentCallbacks
        );
        setTrackPending('screen', false);
      }
    }
  }, [
    connectionStatus,
    currentActive,
    currentCallbacks,
    isScreenActive,
    setTrackPending,
  ]);

  useEffect(() => {
    if (
      connectionStatus === 'error' ||
      phase === 'ended' ||
      screenStatus === 'no-permission' ||
      screenStatus === 'error'
    ) {
      epochRef.current += 1;
      stopAllMediaOnce();
      if (screenStatus === 'no-permission') {
        setActionError(null);
      }
      onTerminalReset?.(screenStatus === 'no-permission');
    } else if (phaseActive) {
      endDispatchedRef.current = false;
    }
  }, [
    connectionStatus,
    onTerminalReset,
    phase,
    phaseActive,
    screenStatus,
    stopAllMediaOnce,
  ]);

  useEffect(() => {
    if (!isMicrophoneActive && !pendingStartRef.current.mic) {
      stopDispatchedRef.current.mic = false;
    }
    if (!isCameraActive && !pendingStartRef.current.camera) {
      stopDispatchedRef.current.camera = false;
    }
    if (!isScreenActive && !pendingStartRef.current.screen) {
      stopDispatchedRef.current.screen = false;
    }
    committedRef.current = {
      scopeKey,
      conversationId,
      phaseActive,
      active: currentActive,
      callbacks: currentCallbacks,
      onEndCall,
      onTerminalReset,
    };
  });

  const reportStopFailure = useCallback(() => {
    if (mountedRef.current) {
      setActionError(m.assistantLiveDescriptionError);
    }
  }, [m.assistantLiveDescriptionError]);

  const stopLateTrack = useCallback(
    async (
      track: MediaTrack,
      stopFn: (() => void | Promise<void>) | undefined
    ) => {
      if (!stopFn) return;
      try {
        await Promise.resolve(stopFn());
      } catch {
        // Best-effort stop for a start that finished after invalidation.
      }
    },
    []
  );

  const runUserMediaStart = useCallback(
    async (
      track: MediaTrack,
      starter: (() => void | Promise<void>) | undefined,
      fallbackError: string,
      conflictTrack?: 'camera' | 'screen'
    ) => {
      if (isNoPermission || offline || !isConnected || !starter) return;
      if (pendingStartRef.current[track]) return;

      const capturedEpoch = epochRef.current;
      const trackVersion = ++trackVersionRef.current[track];
      const visualVersion =
        track === 'camera' || track === 'screen'
          ? ++visualVersionRef.current
          : visualVersionRef.current;
      const stopStarted = stopHandler(track, currentCallbacks);

      if (mountedRef.current) {
        setActionError(null);
      }
      stopDispatchedRef.current[track] = false;
      setTrackPending(track, true);

      if (conflictTrack) {
        trackVersionRef.current[conflictTrack] += 1;
        const conflictActiveOrPending =
          currentActive[conflictTrack] ||
          pendingStartRef.current[conflictTrack];
        if (conflictActiveOrPending) {
          const stopped = await dispatchStopTrack(
            conflictTrack,
            currentActive,
            pendingStartRef.current,
            stopDispatchedRef.current,
            currentCallbacks,
            reportStopFailure
          );
          setTrackPending(conflictTrack, false);
          if (!stopped) {
            if (trackVersionRef.current[track] === trackVersion) {
              setTrackPending(track, false);
            }
            return;
          }
        }
      }

      const isSuperseded = () =>
        epochRef.current !== capturedEpoch ||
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
        await starter();
        if (isSuperseded()) {
          // Started after invalidation, teardown, or mutual-exclusion switch.
          if (trackVersionRef.current[track] === trackVersion) {
            setTrackPending(track, false);
          }
          await stopLateTrack(track, stopStarted);
          return;
        }
        setTrackPending(track, false);
      } catch {
        if (trackVersionRef.current[track] === trackVersion) {
          setTrackPending(track, false);
        }
        if (isSuperseded()) return;
        if (mountedRef.current) {
          setActionError(fallbackError);
        }
      }
    },
    [
      currentActive,
      currentCallbacks,
      isConnected,
      isNoPermission,
      offline,
      reportStopFailure,
      setTrackPending,
      stopLateTrack,
    ]
  );

  const handleMicrophonePress = useCallback(async () => {
    if (isMicrophoneActive || pendingStartRef.current.mic) {
      trackVersionRef.current.mic += 1;
      if (
        screenShareRequiresMicrophone &&
        (isScreenActive || pendingStartRef.current.screen)
      ) {
        visualVersionRef.current += 1;
        trackVersionRef.current.screen += 1;
        void dispatchStopTrack(
          'screen',
          currentActive,
          pendingStartRef.current,
          stopDispatchedRef.current,
          currentCallbacks,
          reportStopFailure
        );
        setTrackPending('screen', false);
      }
      void dispatchStopTrack(
        'mic',
        currentActive,
        pendingStartRef.current,
        stopDispatchedRef.current,
        currentCallbacks,
        reportStopFailure
      );
      setTrackPending('mic', false);
      return;
    }
    await runUserMediaStart(
      'mic',
      onStartMicrophone,
      m.assistantMicrophoneUnavailable
    );
  }, [
    currentActive,
    currentCallbacks,
    isMicrophoneActive,
    isScreenActive,
    m.assistantMicrophoneUnavailable,
    onStartMicrophone,
    reportStopFailure,
    runUserMediaStart,
    screenShareRequiresMicrophone,
    setTrackPending,
  ]);

  const handleCameraPress = useCallback(async () => {
    if (isCameraActive || pendingStartRef.current.camera) {
      visualVersionRef.current += 1;
      trackVersionRef.current.camera += 1;
      void dispatchStopTrack(
        'camera',
        currentActive,
        pendingStartRef.current,
        stopDispatchedRef.current,
        currentCallbacks,
        reportStopFailure
      );
      setTrackPending('camera', false);
      return;
    }
    await runUserMediaStart(
      'camera',
      onStartCamera,
      m.assistantLiveDescriptionError,
      'screen'
    );
  }, [
    currentActive,
    currentCallbacks,
    isCameraActive,
    m.assistantLiveDescriptionError,
    onStartCamera,
    reportStopFailure,
    runUserMediaStart,
    setTrackPending,
  ]);

  const handleStartScreenShare = useCallback(async () => {
    await runUserMediaStart(
      'screen',
      onStartScreenShare,
      m.assistantLiveScreenUnavailable,
      'camera'
    );
  }, [m.assistantLiveScreenUnavailable, onStartScreenShare, runUserMediaStart]);

  const handleStopScreenShare = useCallback(() => {
    visualVersionRef.current += 1;
    trackVersionRef.current.screen += 1;
    void dispatchStopTrack(
      'screen',
      currentActive,
      pendingStartRef.current,
      stopDispatchedRef.current,
      currentCallbacks,
      reportStopFailure
    );
    setTrackPending('screen', false);
  }, [currentActive, currentCallbacks, reportStopFailure, setTrackPending]);

  const handleEndCall = useCallback(async () => {
    const nextEpoch = epochRef.current + 1;
    epochRef.current = nextEpoch;
    endDispatchedRef.current = true;
    stopAllMediaOnce();
    if (mountedRef.current) {
      setActionError(null);
    }
    onTerminalReset?.(false);
    if (!onEndCall) return;
    try {
      await onEndCall();
    } catch {
      if (epochRef.current !== nextEpoch) return;
      if (mountedRef.current) {
        setActionError(m.assistantLiveDescriptionError);
      }
    }
  }, [
    m.assistantLiveDescriptionError,
    onEndCall,
    onTerminalReset,
    stopAllMediaOnce,
  ]);

  const handleCallAgain = useCallback(async () => {
    if (isNoPermission || offline || blocked) return;
    const handler = phase === 'failed' ? (onRetry ?? onCallAgain) : onCallAgain;
    if (!handler) return;
    const capturedEpoch = epochRef.current;
    if (mountedRef.current) {
      setActionError(null);
    }
    try {
      await handler();
    } catch {
      if (epochRef.current !== capturedEpoch) return;
      if (mountedRef.current) {
        setActionError(m.assistantLiveFailureUnknown);
      }
    }
  }, [
    blocked,
    isNoPermission,
    m.assistantLiveFailureUnknown,
    offline,
    onCallAgain,
    onRetry,
    phase,
  ]);

  const canMicrophone = Boolean(
    isMicrophoneActive || pendingTracks.mic
      ? onStopMicrophone
      : onStartMicrophone
  );
  const canCamera = Boolean(
    isCameraActive || pendingTracks.camera ? onStopCamera : onStartCamera
  );
  const canStartScreenShare = Boolean(onStartScreenShare);
  const canStopScreenShare = Boolean(onStopScreenShare);
  const canCallAgain = Boolean(onCallAgain || (phase === 'failed' && onRetry));

  return {
    actionError,
    isMicrophonePending: pendingTracks.mic,
    isCameraPending: pendingTracks.camera,
    isScreenPending: pendingTracks.screen,
    canMicrophone,
    canCamera,
    canStartScreenShare,
    canStopScreenShare,
    canCallAgain,
    handleMicrophonePress,
    handleCameraPress,
    handleStartScreenShare,
    handleStopScreenShare,
    handleEndCall,
    handleCallAgain,
  };
}

export type AssistantLiveMediaLifecycle = ReturnType<
  typeof useLiveCallMediaLifecycle
>;
