'use client';

import { SidebarStructure } from '@tuturuuu/satellite/sidebar-structure';
import type { NavLink } from '@tuturuuu/ui/custom/navigation';
import { usePathname, useSearchParams } from 'next/navigation';
import type { ReactNode } from 'react';
import { useMemo } from 'react';
import { TTR_URL } from '@/constants/common';
import { getMailFolderHref, isMailFolder } from './mail-folders';
import { mailHistoryHref } from './mail-source-selection';
import { mailFolderLocalePrefix } from './mail-workspace-path';
import { MailSidebarPanel } from './mail-sidebar-panel';
import { MailboxSelectionProvider } from './mailbox-selection';

interface StructureProps {
  actions: ReactNode;
  children: ReactNode;
  defaultCollapsed: boolean;
  links: (NavLink | null)[];
  notificationPopover: ReactNode;
  sidebarExpandedWidth: string;
  personalOrWsId: string;
  userPopover: ReactNode;
  workspace: { tier?: string | null } | null;
  wsId: string;
}

export function Structure({
  actions,
  children,
  defaultCollapsed = false,
  links,
  personalOrWsId,
  notificationPopover,
  sidebarExpandedWidth,
  userPopover,
  workspace,
  wsId,
}: StructureProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const localePrefix = mailFolderLocalePrefix(pathname);
  const mailHomeHref =
    localePrefix + getMailFolderHref(personalOrWsId, 'inbox');
  const enhancedLinks = useMemo(
    () =>
      links.map((link) => {
        if (!link) return null;

        const folder = link.id?.replace('mail.folder.', '');
        if (!folder || !isMailFolder(folder)) return link;

        const href = localePrefix + getMailFolderHref(personalOrWsId, folder);
        const nextParams = new URLSearchParams();
        const mailbox = searchParams.get('mailbox');
        const query = searchParams.get('q');

        if (mailbox) nextParams.set('mailbox', mailbox);
        if (query) nextParams.set('q', query);

        const nextQuery = nextParams.toString();

        return {
          ...link,
          aliases: [href],
          href: nextQuery ? `${href}?${nextQuery}` : href,
          matchExact: true,
        };
      }),
    [links, localePrefix, personalOrWsId, searchParams]
  );

  function openCompose() {
    const nextParams = new URLSearchParams(searchParams.toString());
    nextParams.set('compose', '1');
    const nextQuery = nextParams.toString();

    window.history.replaceState(null, '', mailHistoryHref(pathname, nextQuery));
  }

  return (
    <MailboxSelectionProvider key={personalOrWsId} workspaceId={personalOrWsId}>
      <SidebarStructure
        actions={actions}
        appHref={mailHomeHref}
        appId="mail"
        notificationPopover={notificationPopover}
        brandHref={TTR_URL}
        defaultCollapsed={defaultCollapsed}
        links={[]}
        sidebarContentAfter={({ closeOnMobile, isCollapsed }) => (
          <MailSidebarPanel
            closeOnMobile={closeOnMobile}
            folderLinks={enhancedLinks}
            isCollapsed={isCollapsed}
            onCompose={openCompose}
            workspaceId={personalOrWsId}
          />
        )}
        showSettingsButton={false}
        sidebarExpandedWidth={sidebarExpandedWidth}
        sidebarHeaderClassName="border-foreground/10 border-b"
        upgradeExternal
        upgradeHref={`${TTR_URL}/${wsId}/billing`}
        userPopover={userPopover}
        workspace={workspace}
        wsId={wsId}
      >
        {children}
      </SidebarStructure>
    </MailboxSelectionProvider>
  );
}
