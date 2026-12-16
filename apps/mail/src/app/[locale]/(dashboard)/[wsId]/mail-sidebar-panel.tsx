'use client';

import { useQueryClient } from '@tanstack/react-query';
import { Mail, PenLine, Settings } from '@tuturuuu/icons';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@tuturuuu/ui/accordion';
import { Button } from '@tuturuuu/ui/button';
import type { NavLink } from '@tuturuuu/ui/custom/navigation';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { cn } from '@tuturuuu/utils/format';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { parseAsString, parseAsStringLiteral, useQueryState } from 'nuqs';
import { type ReactNode, useEffect, useRef } from 'react';
import { useConnectedMailAccounts } from './connected-mail-accounts';
import { connectedMailFolderQuery } from './connected-mail-folder-query';
import { MailAccountPicker } from './mail-account-picker';
import { MailCreateSharedMailboxDialog } from './mail-create-shared-mailbox-dialog';
import { isMailFolder } from './mail-folders';
import { MailSettingsDialog } from './mail-settings-dialog';
import {
  MailSidebarMailboxes,
  type MailSidebarMailboxesState,
} from './mail-sidebar-mailboxes';
import { useConnectedByDefault, useMailSource } from './mail-source';
import {
  applyMailSelection,
  getSourceFolderHref,
  isConnectedMailFolder,
  mailHistoryHref,
  type MailSelection,
  resolveConnectedAccountId,
  resolveSelectionPathname,
} from './mail-source-selection';
import { prefetchMailThreadPage } from './mail-thread-page-query';
import { useMailboxSelection } from './mailbox-selection';

export function MailSidebarPanel({
  closeOnMobile,
  folderLinks,
  isCollapsed,
  onCompose,
  workspaceId,
}: {
  closeOnMobile?: () => void;
  folderLinks: (NavLink | null)[];
  isCollapsed: boolean;
  onCompose: () => void;
  workspaceId: string;
}) {
  const t = useTranslations('mail');
  const queryClient = useQueryClient();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const {
    activeMailbox,
    activeMailboxId,
    bootstrapQuery,
    mailboxes,
    organizationQuery,
  } = useMailboxSelection();
  const { source, accountId: requestedAccountId } = useMailSource();
  const connectedByDefault = useConnectedByDefault();
  const {
    actorId,
    cacheScope,
    query: accountsQuery,
  } = useConnectedMailAccounts(workspaceId);
  const prefetchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined
  );
  const connectedAccounts = accountsQuery.data ?? [];
  const activeAccountId = resolveConnectedAccountId(
    accountsQuery.data,
    requestedAccountId
  );
  const managed = source === 'managed';
  const mailboxSection: MailSidebarMailboxesState = {
    activeMailboxId: managed ? activeMailboxId : null,
    canCreate: bootstrapQuery.data?.canCreateSharedMailbox === true,
    loading: bootstrapQuery.isLoading,
    mailboxes,
  };
  useEffect(
    () => () => clearTimeout(prefetchTimer.current),
    [activeAccountId, activeMailboxId, actorId, source, workspaceId]
  );
  const [mailSettings, setMailSettings] = useQueryState(
    'mailSettings',
    parseAsStringLiteral(['open']).withOptions({
      history: 'replace',
      shallow: true,
      scroll: false,
    })
  );
  const [, setMailSettingsTab] = useQueryState(
    'mailSettingsTab',
    parseAsString.withOptions({
      history: 'replace',
      shallow: true,
      scroll: false,
    })
  );
  // URL state keeps the dialog open across the rail/panel remount and the
  // mobile drawer closing.
  const [createShared, setCreateShared] = useQueryState(
    'mailCreateShared',
    parseAsStringLiteral(['open']).withOptions({
      history: 'replace',
      shallow: true,
      scroll: false,
    })
  );
  const settingsOpen = mailSettings === 'open';
  const setSettingsOpen = (open: boolean) => {
    void setMailSettings(open ? 'open' : null);
  };
  const customFolders = (
    managed ? (organizationQuery.data?.folders ?? []) : []
  ).filter((folder) => folder.kind === 'custom');
  const customLabels = (
    managed ? (organizationQuery.data?.labels ?? []) : []
  ).filter((label) => label.kind === 'custom');

  const selectSource = (selection: MailSelection) => {
    const params = applyMailSelection(
      searchParams.toString(),
      selection,
      connectedByDefault
    );
    const nextPath = resolveSelectionPathname(pathname, selection);
    window.history.replaceState(
      null,
      '',
      mailHistoryHref(nextPath, params.toString())
    );
    closeOnMobile?.();
  };
  const manageAccounts = () => {
    void setMailSettingsTab('source');
    setSettingsOpen(true);
    closeOnMobile?.();
  };
  const selectMailbox = (mailboxId: string) =>
    selectSource({ kind: 'managed', mailboxId });
  const openCreateShared = () => {
    void setCreateShared('open');
    closeOnMobile?.();
  };
  const compose = () => {
    onCompose();
    closeOnMobile?.();
  };
  const getFolderHref = (href: string | undefined) =>
    getSourceFolderHref({
      accountId: activeAccountId,
      composing: searchParams.get('compose') === '1',
      href,
      mailboxId: activeMailboxId,
      source,
    });
  const visibleFolderLinks = folderLinks.filter(
    (link): link is NavLink =>
      Boolean(link) &&
      (managed || isConnectedMailFolder(link?.id?.replace('mail.folder.', '')))
  );
  const prefetchFolder = (linkId: string | undefined) => {
    const folder = linkId?.replace('mail.folder.', '');
    if (!folder || !isMailFolder(folder)) return;

    if (managed && activeMailboxId) {
      void prefetchMailThreadPage(queryClient, {
        folder,
        mailboxId: activeMailboxId,
        workspaceId,
      });
    } else if (
      !managed &&
      actorId &&
      activeAccountId &&
      connectedAccounts.some(({ id }) => id === activeAccountId) &&
      isConnectedMailFolder(folder)
    ) {
      void queryClient.prefetchInfiniteQuery(
        connectedMailFolderQuery({
          accountId: activeAccountId,
          cacheScope,
          folder,
          workspaceId,
        })
      );
    }
  };

  const cancelFolderIntent = () => clearTimeout(prefetchTimer.current);
  const folderIntent = (linkId: string | undefined) => ({
    onFocus: () => {
      cancelFolderIntent();
      prefetchFolder(linkId);
    },
    onMouseEnter: () => {
      cancelFolderIntent();
      prefetchTimer.current = setTimeout(() => prefetchFolder(linkId), 180);
    },
    onMouseLeave: cancelFolderIntent,
  });

  const dialogs = (
    <>
      <MailSettingsDialog
        mailbox={activeMailbox ?? null}
        onOpenChange={setSettingsOpen}
        onSelectMailbox={selectMailbox}
        open={settingsOpen}
        workspaceId={workspaceId}
      />
      <MailCreateSharedMailboxDialog
        onCreated={(mailbox) => selectMailbox(mailbox.id)}
        onOpenChange={(open) => void setCreateShared(open ? 'open' : null)}
        open={createShared === 'open'}
        workspaceId={workspaceId}
      />
    </>
  );

  if (isCollapsed) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex flex-col items-center gap-3 py-3">
          <IconTooltip label={t('compose')}>
            <Button
              aria-label={t('compose')}
              className="size-10"
              onClick={compose}
              size="icon"
            >
              <PenLine className="size-4" />
            </Button>
          </IconTooltip>
          <div aria-hidden className="h-14" />
        </div>
        <div className="scrollbar-none min-h-0 flex-1 overflow-y-auto">
          <MailSidebarMailboxes
            collapsed
            onCreate={openCreateShared}
            onSelect={selectMailbox}
            state={mailboxSection}
          />
          <div aria-hidden className="h-8" />
          <div className="space-y-0.5">
            {visibleFolderLinks.map((link) => {
              if (!link) return null;
              return (
                <IconTooltip key={link.id} label={String(link.title)}>
                  <Button
                    asChild
                    className="mx-auto flex h-9 w-10"
                    size="icon"
                    variant={
                      pathname === link.href?.split('?')[0]
                        ? 'secondary'
                        : 'ghost'
                    }
                  >
                    <Link
                      aria-label={String(link.title)}
                      aria-current={
                        pathname === link.href?.split('?')[0]
                          ? 'page'
                          : undefined
                      }
                      href={getFolderHref(link.href)}
                      {...folderIntent(link.id)}
                      prefetch
                    >
                      {link.icon}
                    </Link>
                  </Button>
                </IconTooltip>
              );
            })}
          </div>
        </div>
        <div className="flex justify-center border-dynamic border-t p-2">
          <IconTooltip label={t('settings')}>
            <Button
              aria-label={t('settings')}
              className="size-9"
              onClick={() => setSettingsOpen(true)}
              size="icon"
              variant="ghost"
            >
              <Settings className="size-4" />
            </Button>
          </IconTooltip>
        </div>
        {dialogs}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-col gap-3 p-3">
        <Button
          className="h-10 w-full justify-start px-3 shadow-elevation-1"
          onClick={compose}
        >
          <PenLine className="size-4" /> {t('compose')}
        </Button>
        <MailAccountPicker
          onManage={manageAccounts}
          onSelect={selectSource}
          state={{
            accountId: activeAccountId,
            accounts: connectedAccounts,
            loading: bootstrapQuery.isLoading || accountsQuery.isLoading,
            mailboxId: activeMailboxId,
            mailboxes,
            source,
          }}
        />
      </div>
      <Accordion
        className="scrollbar-none min-h-0 flex-1 overflow-y-auto px-2"
        defaultValue={['folders']}
        type="multiple"
      >
        <MailSidebarMailboxes
          collapsed={false}
          onCreate={openCreateShared}
          onSelect={selectMailbox}
          state={mailboxSection}
        />
        <AccordionItem className="border-0" value="folders">
          <AccordionTrigger className="h-8 items-center px-2 py-0 font-medium text-muted-foreground text-xs">
            {t('folders')}
          </AccordionTrigger>
          <AccordionContent className="space-y-0.5 pb-2">
            {visibleFolderLinks.map((link) =>
              link ? (
                <Link
                  className={cn(
                    'flex h-9 items-center gap-2.5 rounded-lg pr-3 pl-4 text-sm transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    pathname === link.href?.split('?')[0] &&
                      'bg-accent font-semibold'
                  )}
                  aria-current={
                    pathname === link.href?.split('?')[0] ? 'page' : undefined
                  }
                  href={getFolderHref(link.href)}
                  key={link.id}
                  onClick={closeOnMobile}
                  {...folderIntent(link.id)}
                  prefetch
                >
                  {link.icon}
                  <span className="min-w-0 flex-1 truncate">{link.title}</span>
                  {managed &&
                  link.id === 'mail.folder.inbox' &&
                  activeMailbox?.unreadCount ? (
                    <span className="rounded-full bg-foreground px-2 py-0.5 text-background text-xs tabular-nums">
                      {activeMailbox.unreadCount}
                    </span>
                  ) : null}
                </Link>
              ) : null
            )}
            {customFolders.map((folder) => (
              <Link
                className="flex items-center gap-2 rounded-xl px-2.5 py-2 text-sm hover:bg-accent"
                href={`${pathname}?mailbox=${activeMailboxId}&folderId=${folder.id}`}
                key={folder.id}
              >
                <Mail className="size-4" />{' '}
                <span className="truncate">{folder.name}</span>
              </Link>
            ))}
          </AccordionContent>
        </AccordionItem>
        {managed ? (
          <AccordionItem className="border-0" value="labels">
            <AccordionTrigger className="px-2 py-2 font-medium text-muted-foreground text-xs">
              <span className="flex min-w-0 flex-1 items-center justify-between gap-2">
                <span>{t('labels')}</span>
                {customLabels.length > 0 ? (
                  <span className="tabular-nums">{customLabels.length}</span>
                ) : null}
              </span>
            </AccordionTrigger>
            <AccordionContent className="space-y-0.5 pb-2">
              {customLabels.map((label) => (
                <Link
                  className="flex items-center gap-2 rounded-xl px-2.5 py-2 text-sm hover:bg-accent"
                  href={`${pathname}?mailbox=${activeMailboxId}&label=${encodeURIComponent(label.slug)}`}
                  key={label.id}
                >
                  <span
                    className="size-2.5 shrink-0 rounded-full bg-foreground/30"
                    style={
                      label.color ? { backgroundColor: label.color } : undefined
                    }
                  />
                  <span className="truncate">{label.name}</span>
                </Link>
              ))}
              {!organizationQuery.isLoading && customLabels.length === 0 ? (
                <p className="px-2.5 py-2 text-muted-foreground text-xs">
                  {t('no_custom_labels')}
                </p>
              ) : null}
            </AccordionContent>
          </AccordionItem>
        ) : null}
      </Accordion>
      <div className="border-dynamic border-t p-2">
        <Button
          className="w-full justify-start"
          onClick={() => setSettingsOpen(true)}
          variant="ghost"
        >
          <Settings className="size-4" />
          {t('settings')}
        </Button>
      </div>
      {dialogs}
    </div>
  );
}

function IconTooltip({
  children,
  label,
}: {
  children: ReactNode;
  label: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}
