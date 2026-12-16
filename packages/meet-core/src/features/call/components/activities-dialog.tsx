'use client';

import { LayoutGrid } from '@tuturuuu/icons';
import {
  SatelliteSettingsDialogShell,
  type SettingsDialogShellProps,
  type SettingsNavGroup,
} from '@tuturuuu/ui/custom/satellite-settings-dialog-shell';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import {
  ALL_ACTIVITIES_TAB,
  activityGroup,
  groupActivities,
} from './activities-catalog';
import {
  ActivityDetailPage,
  type ActivityPlacementControl,
  AllActivitiesPage,
  type ActivityTile,
} from './activities-pages';

type ShellT = SettingsDialogShellProps['t'];

/**
 * The Activities picker, laid out like Settings: Overview first, then the
 * activities grouped by purpose. Its tab persists in `activitiesTab`, apart
 * from the `settingsTab` that Settings uses, while it is open. Starting an activity closes the
 * dialog and opens it as its tile always has; pages such as Timer and Room
 * activities render inside the dialog instead.
 */
export function ActivitiesDialog({
  tiles,
  persistedTab,
  setPersistedTab,
  onClose,
  onReveal,
  onRevealForRoom,
  onFeedback,
  placementPreference,
  heldReason,
}: {
  tiles: readonly ActivityTile[];
  /** The `activitiesTab` URL value, owned by the trigger that clears it. */
  persistedTab: string | null;
  setPersistedTab: (tab: string | null) => unknown;
  onClose: (afterClose?: () => void) => void;
  onReveal?: (activityId: string) => void;
  onRevealForRoom?: (activityId: string, label: string) => void;
  onFeedback?: () => void;
  placementPreference?: ActivityPlacementControl;
  /** Why this person can start nothing (`AllActivitiesPage`). */
  heldReason?: string;
}) {
  const t = useTranslations('meet.call.activities');
  const root = useTranslations();
  const [tab, setTab] = useState(() => persistedTab ?? ALL_ACTIVITIES_TAB);
  const select = useCallback(
    (next: string) => {
      setTab(next);
      void setPersistedTab(next);
    },
    [setPersistedTab]
  );
  const shellT = useCallback<ShellT>(
    (key, values) => {
      if (key === 'common.settings') return t('title');
      if (key === 'settings.back_to_app') return t('back');
      if (key === 'settings.search_settings_placeholder') return t('search');
      return root(key, values);
    },
    [root, t]
  );
  const navItem = (tile: ActivityTile) => ({
    name: tile.id,
    label: tile.label,
    description: tile.description,
    hideContentHeader: !tile.page,
    icon: tile.icon,
    // An open activity leaves its purpose group, so its purpose stays a keyword.
    keywords: [
      ...(tile.description ? [tile.description] : []),
      t(`groups.${activityGroup(tile.id)}`),
    ],
  });
  const open = tiles.filter((tile) => tile.active);
  // What is open leads the sidebar, so its page is one click from any tab.
  const navItems: SettingsNavGroup[] = [
    {
      label: t('groups.overview'),
      items: [
        {
          name: ALL_ACTIVITIES_TAB,
          label: t('all'),
          description: t('all_description'),
          icon: LayoutGrid,
        },
      ],
    },
    ...(open.length
      ? [{ label: t('open_now'), items: open.map(navItem) }]
      : []),
    ...groupActivities(tiles.filter((tile) => !tile.active)).map(
      ({ group, items }) => ({
        label: t(`groups.${group}`),
        items: items.map(navItem),
      })
    ),
  ];
  const launch = (
    tile: ActivityTile,
    afterClose?: () => void,
    options?: { broadcast?: boolean }
  ) => {
    if (tile.page) {
      select(tile.id);
      return;
    }
    // LaunchButton hides launch controls for preview tiles without open.
    if (options?.broadcast && tile.stageId && onRevealForRoom)
      onRevealForRoom(tile.stageId, tile.label);
    else if (tile.stageId && onReveal) onReveal(tile.stageId);
    else if (!tile.active) tile.open?.();
    // Reopening Activities lands on the overview.
    void setPersistedTab(null);
    onClose(afterClose);
  };
  const current = tiles.find((tile) => tile.id === tab);
  return (
    <SatelliteSettingsDialogShell
      t={shellT}
      persistedTab={persistedTab}
      setPersistedTab={setPersistedTab}
      onboardingPanel={null}
      showOnboardingGuide={false}
      navItems={navItems}
      activeTab={tab}
      onActiveTabChange={setTab}
      keyboardNavigation
      // The sidebar and each page heading already say where the reader is.
      showBreadcrumb={false}
    >
      {!current ? (
        <AllActivitiesPage
          tiles={tiles}
          onLaunch={launch}
          onFeedback={onFeedback}
          placementPreference={placementPreference}
          heldReason={heldReason}
        />
      ) : current.page ? (
        current.page(() => onClose())
      ) : (
        <ActivityDetailPage tile={current} onLaunch={launch} />
      )}
    </SatelliteSettingsDialogShell>
  );
}
