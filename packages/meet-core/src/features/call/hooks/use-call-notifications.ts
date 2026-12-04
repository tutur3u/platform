'use client';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { type CallNotice, collectCallNotices } from '../lib/call-notifications';
import type { CallState } from '../lib/call-state';
import { useCallSoundPrefs } from './use-call-sound-prefs';
import { useCallSounds } from './use-call-sounds';
import { useClassTimerSounds } from './use-class-timer-sounds';
import type { CueOutput } from './use-cue-output';

export interface CallNotificationsOptions {
  state: CallState;
  /** In the call. */
  enabled: boolean;
  connected: boolean;
  openPanel: (panel: 'chat' | 'participants') => void;
  activePanel: 'chat' | 'participants' | null;
  audioSuppressed?: boolean;
  /** The call's one cue output; without it each sound hook keeps its own. */
  output?: CueOutput;
}

export function useCallNotifications({
  state,
  enabled,
  connected,
  openPanel,
  activePanel,
  audioSuppressed = false,
  output,
}: CallNotificationsOptions) {
  const t = useTranslations('meet.call');
  const { prefs } = useCallSoundPrefs();
  useCallSounds({
    state,
    prefs,
    enabled,
    connected,
    chatOpen: activePanel === 'chat',
    audioSuppressed,
    output,
  });
  useClassTimerSounds({
    timer: state.classTimerEnabled ? state.classTimer : null,
    clockSkew: state.classTimerClockSkew,
    enabled: enabled && connected,
    audioSuppressed,
    output,
  });
  const pending = useRef(new Map<string, CallNotice>());
  const [visibilityRevision, setVisibilityRevision] = useState(0);
  useEffect(() => {
    const visible = () => {
      if (document.visibilityState !== 'hidden')
        setVisibilityRevision((value) => value + 1);
    };
    document.addEventListener('visibilitychange', visible);
    return () => document.removeEventListener('visibilitychange', visible);
  }, []);
  const previous = useRef(state);
  const wasConnected = useRef(false);
  const waitingSeen = useRef(new Set<string>());
  const chatToasts = useRef(new Set<string>());
  useEffect(() => {
    if (activePanel !== 'chat') return;
    for (const id of chatToasts.current) toast.dismiss(id);
    chatToasts.current.clear();
  }, [activePanel]);
  useEffect(() => {
    // Visibility changes flush queued notices even without a room update.
    void visibilityRevision;
    const notices =
      enabled && connected && wasConnected.current
        ? collectCallNotices(previous.current, state).filter(
            (notice) => notice.kind !== 'waiting'
          )
        : [];
    if (
      enabled &&
      connected &&
      state.admission === 'admitted' &&
      !state.ended &&
      state.role === 'host'
    ) {
      for (const person of state.waiting) {
        if (!waitingSeen.current.has(person.userId))
          notices.push({
            id: `waiting:${person.userId}`,
            kind: 'waiting',
            name: person.displayName,
          });
      }
      waitingSeen.current = new Set(
        state.waiting.map((person) => person.userId)
      );
    }
    previous.current = state;
    wasConnected.current = connected;
    if (!enabled || !connected || state.ended || state.admission !== 'admitted')
      pending.current.clear();
    for (const notice of notices) {
      pending.current.set(notice.id, notice);
      // Bound background accumulation without retaining entire room history.
      if (pending.current.size > 50)
        pending.current.delete(pending.current.keys().next().value!);
    }
    if (document.visibilityState === 'hidden') return;
    const visibleNotices = [...pending.current.values()].filter(
      (notice) =>
        (notice.kind !== 'chat' || activePanel !== 'chat') &&
        (notice.kind !== 'waiting' ||
          (state.role === 'host' &&
            state.waiting.some(
              (person) => notice.id === `waiting:${person.userId}`
            )))
    );
    pending.current.clear();
    for (const notice of visibleNotices) {
      if (notice.kind === 'chat') chatToasts.current.add(notice.id);
      const panel = notice.kind === 'chat' ? 'chat' : 'participants';
      toast.info(t(`notice_${notice.kind}`, { name: notice.name }), {
        id: notice.kind === 'chat' ? notice.id : undefined,
        onDismiss: () => chatToasts.current.delete(notice.id),
        onAutoClose: () => chatToasts.current.delete(notice.id),
        description: notice.body?.slice(0, 140),
        duration: notice.kind === 'waiting' ? 10000 : 5000,
        action: {
          label: t(notice.kind === 'waiting' ? 'review_requests' : 'view'),
          onClick: () => openPanel(panel),
        },
      });
    }
  }, [
    state,
    visibilityRevision,
    enabled,
    connected,
    openPanel,
    activePanel,
    t,
  ]);
}
