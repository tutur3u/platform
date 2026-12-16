'use client';

import { ArrowUp, LayoutGrid, X } from '@tuturuuu/icons';
import {
  SidebarNavigationItemContent,
  satelliteNavigationItemClass,
} from '@tuturuuu/ui/custom/satellite-navigation';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { useCallback, useEffect, useState } from 'react';

export const SIDEBAR_APPS_HINT_DISMISSED_KEY =
  'tuturuuu-apps-launcher-sidebar-hint-dismissed';

type SwitcherHintState =
  | { status: 'unhydrated' }
  | { status: 'visible' }
  | { status: 'dismissed' };

export function readSidebarAppsHintDismissed(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(SIDEBAR_APPS_HINT_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeSidebarAppsHintDismissed(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SIDEBAR_APPS_HINT_DISMISSED_KEY, '1');
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

export interface SidebarAppsDiscoverabilityProps {
  allAppsLabel: string;
  appsLauncherOpen: boolean;
  dismissHintLabel: string;
  hintText: string;
  isCollapsed: boolean;
  onOpenApps: () => void;
}

/**
 * Compact discoverability entry beneath Dashboard/Mira in the minimal platform
 * sidebar: an "All apps" button that opens the shared Platform app switcher,
 * paired with a one-time dismissible hint pointing at the header switcher.
 */
export function SidebarAppsDiscoverability({
  allAppsLabel,
  appsLauncherOpen,
  dismissHintLabel,
  hintText,
  isCollapsed,
  onOpenApps,
}: SidebarAppsDiscoverabilityProps) {
  const [hintState, setHintState] = useState<SwitcherHintState>({
    status: 'unhydrated',
  });

  const dismissHint = useCallback(() => {
    writeSidebarAppsHintDismissed();
    setHintState({ status: 'dismissed' });
  }, []);

  useEffect(() => {
    if (appsLauncherOpen) {
      writeSidebarAppsHintDismissed();
      setHintState({ status: 'dismissed' });
      return;
    }

    setHintState((current) => {
      if (current.status !== 'unhydrated') return current;
      return readSidebarAppsHintDismissed()
        ? { status: 'dismissed' }
        : { status: 'visible' };
    });
  }, [appsLauncherOpen]);

  const handleOpenApps = () => {
    dismissHint();
    onOpenApps();
  };

  const allAppsButton = (
    <button
      aria-expanded={appsLauncherOpen}
      aria-haspopup="dialog"
      aria-label={allAppsLabel}
      className={satelliteNavigationItemClass({ isCollapsed })}
      data-slot="sidebar-all-apps-button"
      onClick={handleOpenApps}
      type="button"
    >
      <SidebarNavigationItemContent
        icon={<LayoutGrid aria-hidden className="h-5 w-5" />}
        isCollapsed={isCollapsed}
        title={allAppsLabel}
      />
    </button>
  );

  return (
    <div className="-mt-1.5 px-2 pb-2" data-slot="sidebar-apps-discoverability">
      {isCollapsed ? (
        <Tooltip>
          <TooltipTrigger asChild>{allAppsButton}</TooltipTrigger>
          <TooltipContent side="right">{allAppsLabel}</TooltipContent>
        </Tooltip>
      ) : (
        allAppsButton
      )}

      {!isCollapsed && hintState.status === 'visible' && (
        <div
          className="mt-1.5 flex items-start gap-2 rounded-md border border-border/60 bg-muted/50 px-2.5 py-2 text-muted-foreground text-xs"
          data-slot="sidebar-apps-switcher-hint"
          role="note"
        >
          <ArrowUp
            aria-hidden
            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-foreground/70"
          />
          <p className="min-w-0 flex-1 leading-snug">{hintText}</p>
          <button
            aria-label={dismissHintLabel}
            className="-mt-0.5 -mr-1 flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            data-slot="sidebar-apps-hint-dismiss"
            onClick={dismissHint}
            type="button"
          >
            <X aria-hidden className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
