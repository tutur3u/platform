'use client';

import { SETTINGS_DIALOG_OPEN_INTENT_EVENT } from '@tuturuuu/ui/hooks/settings-dialog-url';
import { useSettingsDialogShortcut } from '@tuturuuu/ui/hooks/use-settings-dialog-shortcut';
import { useSettingsDialogUrlState } from '@tuturuuu/ui/hooks/use-settings-dialog-url-state';
import {
  createContext,
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
} from 'react';
import type { MeetSettingsSurface } from './surface';

/** What every settings entry point on one room page shares. */
export type MeetSettingsBase = Pick<
  MeetSettingsSurface,
  'account' | 'workspace' | 'meeting' | 'siteKey'
>;

type RoomSettings = {
  base: MeetSettingsBase;
  open: (page?: string) => void;
  /** The control settings were asked to return focus to, if one was named. */
  origin: RefObject<HTMLElement | null>;
};

const Context = createContext<RoomSettings | null>(null);

type Intent = { settingsTab?: string; returnFocus?: HTMLElement };

/**
 * Asks the page to open Meet settings. The workspace shell and the room page
 * each answer, so a control works in both without knowing which one it is in.
 */
export function openMeetSettings(
  page?: string,
  returnFocus?: HTMLElement | null
) {
  window.dispatchEvent(
    new CustomEvent<Intent>(SETTINGS_DIALOG_OPEN_INTENT_EVENT, {
      cancelable: true,
      detail: { settingsTab: page, returnFocus: returnFocus ?? undefined },
    })
  );
}

/**
 * Owns Meet settings on a room page: the waiting screen, the call and its
 * ended page. Whether they are open, and on which page, lives in the URL, so
 * links and the Back button work; a `MeetSettingsMount` renders the dialog.
 */
export function MeetSettingsProvider({
  children,
  ...values
}: MeetSettingsBase & { children: ReactNode }) {
  const outer = useContext(Context);
  const { openSettings } = useSettingsDialogUrlState();
  const origin = useRef<HTMLElement | null>(null);
  const { account, workspace, meeting, siteKey } = values;
  const open = useCallback(
    (page?: string) => openSettings(page ?? null),
    [openSettings]
  );
  const openDefault = useCallback(() => open(), [open]);
  const own = !outer;
  useSettingsDialogShortcut({ enabled: own, onOpen: openDefault });
  useEffect(() => {
    if (!own) return;
    const answer = (event: Event) => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      const { settingsTab, returnFocus } =
        (event as CustomEvent<Intent | undefined>).detail ?? {};
      origin.current = returnFocus ?? null;
      open(settingsTab);
    };
    window.addEventListener(SETTINGS_DIALOG_OPEN_INTENT_EVENT, answer);
    return () =>
      window.removeEventListener(SETTINGS_DIALOG_OPEN_INTENT_EVENT, answer);
  }, [open, own]);
  const value = useMemo(
    () =>
      outer ?? {
        base: { account, workspace, meeting, siteKey },
        open,
        origin,
      },
    [account, meeting, open, outer, siteKey, workspace]
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/** Opens settings on a page, or null where the page has no settings. */
export function useOpenMeetSettings() {
  return useContext(Context)?.open ?? null;
}

export function useRoomMeetSettings() {
  return useContext(Context);
}
