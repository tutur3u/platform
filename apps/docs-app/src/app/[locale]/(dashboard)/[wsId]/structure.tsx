'use client';

import { SidebarStructure } from '@tuturuuu/satellite/sidebar-structure';
import type { NavLink } from '@tuturuuu/ui/custom/navigation';
import { usePathname } from '@tuturuuu/start-bridge/next/navigation';
import type { ReactNode } from 'react';
import { TTR_URL } from '@/constants/common';
import { isDocumentPath } from './_lib/document-path';
import { WorkspaceSelect } from './workspace-select';

interface StructureProps {
  actions: ReactNode;
  children: ReactNode;
  defaultCollapsed: boolean;
  links: (NavLink | null)[];
  notificationPopover: ReactNode;
  userPopover: ReactNode;
  workspace: {
    id?: string | null;
    name?: string | null;
    personal?: boolean | null;
    tier?: string | null;
  } | null;
  wsId: string;
}

export function Structure({
  actions,
  children,
  defaultCollapsed,
  links,
  notificationPopover,
  userPopover,
  workspace,
  wsId,
}: StructureProps) {
  // The editor runs edge to edge; the document list keeps the shell gutter.
  const fullBleed = isDocumentPath(usePathname() ?? '');

  return (
    <SidebarStructure
      actions={actions}
      appId="documents"
      brandHref={TTR_URL}
      contentFullBleed={fullBleed}
      defaultCollapsed={defaultCollapsed}
      links={links}
      notificationPopover={notificationPopover}
      showSuiteApps
      upgradeExternal
      upgradeHref={`${TTR_URL}/${wsId}/billing`}
      userPopover={userPopover}
      workspace={workspace}
      workspaceSelect={({ isCollapsed, standalone }) => (
        <WorkspaceSelect
          hideLeading={isCollapsed}
          standalone={standalone}
          wsId={wsId}
        />
      )}
      wsId={wsId}
    >
      {children}
    </SidebarStructure>
  );
}
