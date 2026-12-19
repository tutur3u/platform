'use client';

import { FileSpreadsheet, Presentation } from '@tuturuuu/icons';
import { WorkspaceSelect } from '@tuturuuu/ui/custom/workspace-select';
import { toWorkspaceSlug } from '@tuturuuu/utils/constants';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { fetchSatelliteWorkspaces } from '../utils/workspace-actions';
import {
  SidebarStructure,
  type SidebarStructureProps,
} from './sidebar-structure';

type OfficeStructureProps = Pick<
  SidebarStructureProps,
  | 'actions'
  | 'children'
  | 'defaultCollapsed'
  | 'notificationPopover'
  | 'userPopover'
> & {
  app: 'slides' | 'sheets';
  webAppUrl: string;
  workspace: {
    id: string;
    name: string | null;
    personal: boolean | null;
    tier?: string | null;
  };
};

export function OfficeStructure({
  app,
  webAppUrl,
  workspace,
  children,
  ...slots
}: OfficeStructureProps) {
  const pathname = usePathname() ?? '';
  const t = useTranslations('command_launcher.app_names');
  // The presenter owns the viewport, including its keyboard shortcuts.
  if (
    app === 'slides' &&
    pathname.split('/').filter(Boolean).at(-1) === 'present'
  )
    return <>{children}</>;

  const slug = toWorkspaceSlug(workspace.id, {
    personal: Boolean(workspace.personal),
  });
  const href = `/${slug}`;
  const Icon = app === 'slides' ? Presentation : FileSpreadsheet;
  return (
    <SidebarStructure
      {...slots}
      appId={app}
      appHref={href}
      brandHref={webAppUrl}
      links={[
        {
          title: t(app),
          href,
          aliases: slug === workspace.id ? undefined : [`/${workspace.id}`],
          icon: <Icon className="size-4" />,
          matchExact: false,
        },
      ]}
      showSuiteApps
      upgradeExternal
      upgradeHref={`${webAppUrl}/${slug}/billing`}
      workspace={workspace}
      wsId={workspace.id}
      workspaceSelect={({ isCollapsed, standalone }) => (
        <WorkspaceSelect
          wsId={workspace.id}
          hideLeading={isCollapsed}
          standalone={standalone}
          fetchWorkspaces={fetchSatelliteWorkspaces}
          resolveNextPathname={({ nextSlug }) => `/${nextSlug}`}
          platformWorkspaceSetupUrl={webAppUrl}
        />
      )}
    >
      {children}
    </SidebarStructure>
  );
}
