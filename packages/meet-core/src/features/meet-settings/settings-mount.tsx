'use client';

import { useQuery } from '@tanstack/react-query';
import { Dialog } from '@tuturuuu/ui/dialog';
import { SettingsDialogFocusContext } from '@tuturuuu/ui/hooks/use-settings-dialog-focus-return';
import { useSettingsDialogUrlState } from '@tuturuuu/ui/hooks/use-settings-dialog-url-state';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import {
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useRoomMeetSettings } from './open-settings';
import type { MeetSettingsSurface } from './surface';
import { useOpenerFocus } from './use-opener-focus';

/**
 * Meet settings, downloaded the first time they open. If the download fails
 * they close with a message, so the call or page underneath carries on.
 */
export function LazyMeetSettingsDialog({
  surface,
}: {
  surface: MeetSettingsSurface;
}) {
  const t = useTranslations('meet.settings');
  const { open, tab, closeSettings } = useSettingsDialogUrlState();
  const { data, isError } = useQuery({
    queryKey: ['meet-settings-dialog'],
    queryFn: async () => ({
      Dialog: (await import('./meet-settings-dialog')).MeetSettingsDialog,
    }),
    enabled: open,
    networkMode: 'always',
    retry: 1,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
    structuralSharing: false,
  });
  useEffect(() => {
    if (!open || !isError) return;
    toast.error(t('load_failed'));
    closeSettings();
  }, [closeSettings, isError, open, t]);
  // Each opening starts from its requested page; changing pages inside one
  // opening rewrites the URL and must keep the same dialog.
  const [session, setSession] = useState({ id: 0, open, tab });
  if (session.open !== open)
    setSession({
      id: open ? session.id + 1 : session.id,
      open,
      tab: open ? tab : session.tab,
    });
  if (!data) return null;
  return (
    <data.Dialog key={session.id} surface={surface} defaultTab={session.tab} />
  );
}

/**
 * Renders a room page's settings dialog with what its current stage knows:
 * the live call, or the waiting screen's devices. One stage mounts at a time.
 */
export function MeetSettingsMount({
  fallback,
  ...stage
}: Pick<
  MeetSettingsSurface,
  'place' | 'call' | 'devices' | 'mediaPolicy' | 'meeting'
> & {
  /** Takes focus when the control that opened settings is gone. */
  fallback?: RefObject<HTMLElement | null>;
}) {
  const settings = useRoomMeetSettings();
  const { open, closeSettings } = useSettingsDialogUrlState();
  const restoreFocus = useOpenerFocus(open, fallback, settings?.origin);
  // A link followed before joining stays open into the call, but settings left
  // open when the call ends must not come back on the next join.
  const close = useRef(closeSettings);
  useLayoutEffect(() => {
    close.current = closeSettings;
  });
  const inCall = stage.place === 'call';
  useEffect(() => {
    if (!inCall) return;
    return () => close.current();
  }, [inCall]);
  const base = settings?.base;
  if (!base) return null;
  const surface: MeetSettingsSurface = {
    ...base,
    ...stage,
    meeting: stage.meeting
      ? { ...base.meeting, ...stage.meeting }
      : base.meeting,
  };
  return (
    <SettingsDialogFocusContext.Provider value={restoreFocus}>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) closeSettings();
        }}
      >
        <LazyMeetSettingsDialog surface={surface} />
      </Dialog>
    </SettingsDialogFocusContext.Provider>
  );
}
