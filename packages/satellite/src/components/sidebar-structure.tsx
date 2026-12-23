'use client';

import type { NavLink } from '@tuturuuu/ui/custom/navigation';
import { SatelliteShell } from '@tuturuuu/ui/custom/satellite-shell';
import { SidebarFooterActions } from '@tuturuuu/ui/custom/sidebar-footer-actions';
import { TuturuuLogo } from '@tuturuuu/ui/custom/tuturuuu-logo';
import { useSatelliteShell } from '@tuturuuu/ui/custom/use-satellite-shell';
import { useSettingsDialogUrlState } from '@tuturuuu/ui/hooks/use-settings-dialog-url-state';
import type { LaunchableWorkspace } from '@tuturuuu/utils/launchable-apps';
import { setCookie } from 'cookies-next';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type ReactNode, Suspense } from 'react';
import { SIDEBAR_COLLAPSED_COOKIE_NAME } from '../constants/common';
import {
  getSidebarCookieOptions,
  useSidebar,
} from '../context/sidebar-context';
import { AppsLauncherDialog } from './apps-launcher';
import type { AppBrandId } from './fixed-app-brand';
import { SidebarSettingsButton } from './sidebar-settings-button';
import { SidebarStructureContent } from './sidebar-structure-content';
import { isOfficeSuiteApp } from './office-suite-apps';
import { SidebarSuiteApps } from './sidebar-suite-apps';

import {
  getFilteredLinks,
  type WorkspaceSelectRenderer,
} from './sidebar-structure-utils';
import { WorkspaceSelectorProvider } from './workspace-selector-context';

export { SidebarOverlayLayout } from './sidebar-overlay-layout';

const persistCollapsed = (collapsed: boolean) =>
  setCookie(
    SIDEBAR_COLLAPSED_COOKIE_NAME,
    collapsed,
    getSidebarCookieOptions()
  );

export interface SidebarStructureProps {
  actions: ReactNode;
  appHref?: string;
  appId: AppBrandId;
  brandActions?: ReactNode;
  brandHref?: string;
  childContainerClassName?: string;
  contentFullBleed?: boolean;
  children: ReactNode;
  defaultCollapsed?: boolean;
  links: (NavLink | null)[];
  notificationPopover?: ReactNode;
  sidebarCollapsedWidth?: string;
  sidebarContentAfter?: ReactNode | WorkspaceSelectRenderer;
  sidebarExpandedWidth?: string;
  /** Default width in the desktop app, where the user can drag it. */
  sidebarDesktopWidth?: string;
  sidebarHeaderClassName?: string;
  sidebarHeaderHeight?: string;
  showSettingsButton?: boolean;
  showUpgrade?: boolean;
  /** Office suite apps list the other suite apps and All apps in the sidebar. */
  showSuiteApps?: boolean;
  upgradeExternal?: boolean;
  upgradeHref?: string;
  userPopover: ReactNode;
  workspace: {
    id?: string | null;
    name?: string | null;
    personal?: boolean | null;
    tier?: string | null;
  } | null;
  workspaceSelect?: WorkspaceSelectRenderer;
  wsId: string;
}

export function SidebarStructure({
  actions,
  appHref,
  appId,
  brandActions,
  brandHref = '/',
  childContainerClassName,
  contentFullBleed,
  children,
  defaultCollapsed = false,
  links,
  notificationPopover,
  sidebarCollapsedWidth,
  sidebarContentAfter,
  sidebarExpandedWidth,
  sidebarDesktopWidth,
  sidebarHeaderClassName,
  sidebarHeaderHeight,
  showSettingsButton = true,
  showUpgrade,
  showSuiteApps = false,
  upgradeExternal = false,
  upgradeHref,
  userPopover,
  workspace,
  workspaceSelect,
  wsId,
}: SidebarStructureProps) {
  const t = useTranslations();
  const pathname = usePathname();
  const { open: settingsDialogOpen } = useSettingsDialogUrlState();
  const { behavior: configuredBehavior, handleBehaviorChange } = useSidebar();
  const {
    behavior,
    isCollapsed,
    mobileSidebarOpen,
    setIsCollapsed,
    appsLauncherOpen,
    setAppsLauncherOpen,
    navState,
    setNavState,
    backButton,
    handleToggle,
    expandSidebar,
    closeOnMobile,
    onMouseEnter,
    onMouseLeave,
  } = useSatelliteShell({
    pathname,
    links,
    defaultCollapsed,
    behavior: configuredBehavior,
    // The account footer can own Settings, so keep it mounted while open.
    holdBehavior: settingsDialogOpen,
    handleBehaviorChange,
    backLabel: t('common.back'),
    persistCollapsed,
  });
  const filteredCurrentLinks = getFilteredLinks(navState.currentLinks);
  const currentTitle = navState.titleHistory.at(-1);
  const appContent =
    typeof sidebarContentAfter === 'function'
      ? sidebarContentAfter({
          closeOnMobile,
          expandSidebar,
          isCollapsed,
          setIsCollapsed,
        })
      : sidebarContentAfter;
  const currentWorkspace: LaunchableWorkspace = {
    id: workspace?.id ?? wsId,
    name: workspace?.name ?? null,
    personal: workspace?.personal ?? false,
  };
  const suiteApps =
    showSuiteApps && isOfficeSuiteApp(appId) ? (
      <SidebarSuiteApps
        appsLauncherOpen={appsLauncherOpen}
        currentApp={appId}
        isCollapsed={isCollapsed}
        onOpenApps={() => setAppsLauncherOpen(true)}
        workspace={currentWorkspace}
      />
    ) : null;
  const extraContent =
    appContent && suiteApps ? (
      <>
        {suiteApps}
        {appContent}
      </>
    ) : (
      (suiteApps ?? appContent)
    );
  return (
    <>
      <AppsLauncherDialog
        currentWorkspace={currentWorkspace}
        onOpenChange={setAppsLauncherOpen}
        open={appsLauncherOpen}
      />
      <WorkspaceSelectorProvider
        renderWorkspaceSelect={workspaceSelect}
        visible
        workspace={currentWorkspace}
      >
        <SatelliteShell
          actions={actions}
          contentFullBleed={contentFullBleed}
          feedbackButton={
            <SidebarFooterActions
              isCollapsed={isCollapsed}
              isFreeTier={workspace && (workspace.tier ?? 'FREE') === 'FREE'}
              showUpgrade={showUpgrade ?? true}
              upgradeExternal={upgradeExternal}
              upgradeHref={upgradeHref}
              wsId={wsId}
            />
          }
          header={null}
          hideSizeToggle={behavior === 'hover' || behavior === 'minimal'}
          isCollapsed={isCollapsed}
          mobileSidebarOpen={mobileSidebarOpen}
          notificationPopover={notificationPopover}
          onMouseEnter={onMouseEnter}
          onMouseLeave={onMouseLeave}
          sidebarOverlayOpen={appsLauncherOpen || settingsDialogOpen}
          overlayOnExpand={behavior === 'hover' || behavior === 'minimal'}
          sidebarMinimal={behavior === 'minimal'}
          sidebarLabels={{
            open: t('common.open_sidebar'),
            close: t('common.close_sidebar'),
            resize: t('common.resize_sidebar'),
          }}
          sidebarCollapsedWidth={sidebarCollapsedWidth}
          sidebarExpandedWidth={sidebarExpandedWidth}
          sidebarDesktop={{ id: appId, width: sidebarDesktopWidth }}
          sidebarHeaderClassName={sidebarHeaderClassName}
          sidebarHeaderHeight={sidebarHeaderHeight}
          setIsCollapsed={handleToggle}
          sidebarContent={
            <SidebarStructureContent
              backButton={backButton}
              currentTitle={currentTitle}
              extraContent={extraContent}
              filteredCurrentLinks={filteredCurrentLinks}
              isCollapsed={isCollapsed}
              navState={navState}
              setIsCollapsed={setIsCollapsed}
              setNavState={setNavState}
              workspaceSelect={workspaceSelect}
              currentWorkspace={currentWorkspace}
              wsId={wsId}
            />
          }
          homeLabel={t('common.home')}
          collapsedLogo={
            <TuturuuLogo alt="" className="h-7 w-7" height={32} width={32} />
          }
          brand={{
            appName: t(`command_launcher.app_names.${appId}`),
            appHref: appHref ?? `/${wsId}`,
            centralHref: brandHref,
            launcherLabel: t('command_launcher.apps'),
            onAppClick: () => setAppsLauncherOpen(true),
            LinkComponent: Link,
            // Same size as the rail logo, so expanding keeps the logo still.
            logo: (
              <TuturuuLogo alt="" className="size-7" height={32} width={32} />
            ),
            actions: brandActions,
          }}
          userPopover={userPopover}
          sidebarUtility={
            showSettingsButton ? (
              <SidebarSettingsButton
                isCollapsed={isCollapsed}
                label={t('common.settings')}
              />
            ) : null
          }
        >
          <Suspense
            fallback={<div aria-busy="true" className="min-h-40 flex-1" />}
          >
            {childContainerClassName ? (
              <div className={childContainerClassName}>{children}</div>
            ) : (
              children
            )}
          </Suspense>
        </SatelliteShell>
      </WorkspaceSelectorProvider>
    </>
  );
}
