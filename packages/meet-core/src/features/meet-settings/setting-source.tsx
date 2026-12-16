'use client';

import { createContext, type ReactNode, useContext } from 'react';
import type { MeetSettingsScope } from './pages';
import {
  type MeetSettingKey,
  type SettingReason,
  sharedReason,
} from './setting-access';
import type { SettingsPatch, SettingValues } from './setting-values';

/** The settings of one scope, as every page reads and changes them. */
export type SettingSource = {
  scope: MeetSettingsScope;
  status: 'ready' | 'loading' | 'error';
  /** Null when this person may not see the values. */
  values: SettingValues | null;
  reason: (key: MeetSettingKey) => SettingReason | null;
  /** The most people the host's plan allows, when it is known. */
  maximum?: number;
  /**
   * Whether a setting belongs on the page: an older realtime Worker lacks
   * some, and live activities are a pilot that only a live room can confirm.
   */
  supports: (feature: string) => boolean;
  save: (patch: SettingsPatch) => void;
  retry: () => void;
};

type PageSource = SettingSource & {
  /** The reason the page states once, and the element that states it. */
  shared: { reason: SettingReason; id: string } | null;
  /** How a setting that cannot change says so: itself, or by the page. */
  explain: (key: MeetSettingKey) => {
    own: SettingReason | null;
    noticeId?: string;
  };
};

const Source = createContext<PageSource | null>(null);

export function useSettingSource() {
  const source = useContext(Source);
  if (!source) throw new Error('A setting needs a SettingSourceProvider');
  return source;
}

export function SettingSourceProvider({
  source,
  settings,
  noticeId,
  children,
}: {
  source: SettingSource;
  /** Every setting the page shows. */
  settings: readonly MeetSettingKey[];
  noticeId: string;
  children: ReactNode;
}) {
  const reason = sharedReason(settings.map(source.reason));
  return (
    <Source.Provider
      value={{
        ...source,
        shared: reason && { reason, id: noticeId },
        explain: (key) => {
          const own = source.reason(key);
          return own && own === reason ? { own: null, noticeId } : { own };
        },
      }}
    >
      {children}
    </Source.Provider>
  );
}
