'use client';

import { LayoutGrid } from '@tuturuuu/icons';
import type { NavLink } from '@tuturuuu/ui/custom/navigation';
import {
  SidebarNavigation,
  SidebarNavigationItemContent,
  satelliteNavigationItemClass,
} from '@tuturuuu/ui/custom/satellite-navigation';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import {
  getLaunchableApp,
  type LaunchableWorkspace,
} from '@tuturuuu/utils/launchable-apps';
import { useTranslations } from 'next-intl';
import { useSyncExternalStore } from 'react';
import { getAppLauncherIcon } from './apps-launcher-icons';
import { OFFICE_SUITE_APP_SLUGS } from './office-suite-apps';
import { resolveAppsLauncherUrl } from './apps-launcher-url';
import { useAppsLauncherAccess } from './use-apps-launcher-access';

export {
  isOfficeSuiteApp,
  OFFICE_SUITE_APP_SLUGS,
  type OfficeSuiteAppSlug,
} from './office-suite-apps';

const subscribeToNothing = () => () => {};
const readOrigin = () => window.location.origin;
const readNoOrigin = () => null;

export interface SidebarSuiteAppsProps {
  appsLauncherOpen: boolean;
  currentApp: string;
  isCollapsed: boolean;
  onOpenApps: () => void;
  workspace: LaunchableWorkspace;
}

/**
 * The sidebar Apps section of an Office suite app: the other suite apps the
 * workspace can open, then All apps, which opens the apps launcher. Apps the
 * workspace cannot open stay hidden, including while access is loading.
 */
export function SidebarSuiteApps({
  appsLauncherOpen,
  currentApp,
  isCollapsed,
  onOpenApps,
  workspace,
}: SidebarSuiteAppsProps) {
  const t = useTranslations('command_launcher');
  const origin = useSyncExternalStore(
    subscribeToNothing,
    readOrigin,
    readNoOrigin
  );
  const getAppAccess = useAppsLauncherAccess(true, workspace, {
    keepDuringRefetch: true,
  });
  const apps = OFFICE_SUITE_APP_SLUGS.flatMap((slug) => {
    if (slug === currentApp) return [];
    const app = getLaunchableApp(slug);
    return app && getAppAccess(app) === 'allowed' ? [app] : [];
  });
  const sectionLabel = t('apps');

  const links: NavLink[] = [
    ...(origin ? apps : []).map((app) => {
      const Icon = getAppLauncherIcon(app);
      return {
        appSlug: app.slug,
        external: true,
        href: resolveAppsLauncherUrl(app, {
          currentOrigin: origin ?? undefined,
          currentWorkspace: workspace,
        }),
        icon: <Icon aria-hidden className="size-4" />,
        sectionLabel,
        title: t(`app_names.${app.slug}`),
      };
    }),
    {
      icon: <LayoutGrid aria-hidden className="size-4" />,
      onClick: onOpenApps,
      sectionLabel,
      title: t('all_apps'),
    },
  ];

  // Other apps load as full documents; All apps opens the apps launcher.
  const renderLink = (link: NavLink) => {
    const content = (
      <SidebarNavigationItemContent
        icon={link.icon}
        isCollapsed={isCollapsed}
        title={link.title}
      />
    );
    const item = link.href ? (
      <a
        aria-label={isCollapsed ? link.title : undefined}
        className={satelliteNavigationItemClass({ isCollapsed })}
        data-app-slug={link.appSlug}
        data-slot="sidebar-suite-app"
        href={link.href}
      >
        {content}
      </a>
    ) : (
      <button
        aria-expanded={appsLauncherOpen}
        aria-haspopup="dialog"
        aria-label={isCollapsed ? link.title : undefined}
        className={satelliteNavigationItemClass({ isCollapsed })}
        data-slot="sidebar-suite-all-apps"
        onClick={link.onClick}
        type="button"
      >
        {content}
      </button>
    );
    if (!isCollapsed) return item;
    return (
      <Tooltip>
        <TooltipTrigger asChild>{item}</TooltipTrigger>
        <TooltipContent side="right">{link.title}</TooltipContent>
      </Tooltip>
    );
  };

  return (
    <SidebarNavigation
      className="scrollbar-none min-h-0 overflow-y-auto"
      isCollapsed={isCollapsed}
      label={sectionLabel}
      links={links}
      renderLink={renderLink}
    />
  );
}
