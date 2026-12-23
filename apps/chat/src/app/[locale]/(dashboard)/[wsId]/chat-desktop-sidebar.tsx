'use client';

import { Funnel, Globe2, Plus, Search } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { ChatSidebarPanel } from '@tuturuuu/ui/chat/chat-sidebar-panel';
import { FriendRequestsButton } from '@tuturuuu/ui/chat/friend-requests-button';
import {
  CHAT_QUICK_FILTERS,
  type ChatConversationArchiveFilter,
  type ChatConversationScope,
  type ChatQuickFilter,
  normalizeChatConversationScope,
} from '@tuturuuu/ui/chat/utils';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { Input } from '@tuturuuu/ui/input';
import { ToggleGroup, ToggleGroupItem } from '@tuturuuu/ui/toggle-group';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';

const ARCHIVE_FILTERS = ['active', 'archived', 'all'] as const;

interface ChatDesktopSidebarProps {
  archiveFilter: ChatConversationArchiveFilter;
  closeOnMobile?: () => void;
  createOpen: boolean;
  currentUserId: string;
  defaultConversationScope: ChatConversationScope;
  isCollapsed: boolean;
  onArchiveFilterChange: (filter: ChatConversationArchiveFilter) => void;
  onCreateOpenChange: (open: boolean) => void;
  onQuickFilterChange: (filter: ChatQuickFilter) => void;
  onSearchChange: (value: string) => void;
  quickFilter: ChatQuickFilter;
  searchValue: string;
  wsId: string;
}

/**
 * Chat's sidebar in the desktop app: one list of every conversation instead of
 * the column of workspaces and the personal and workspace tabs. Layout only:
 * it asks for the same conversations as the website.
 */
export function ChatDesktopSidebar({
  archiveFilter,
  closeOnMobile,
  createOpen,
  currentUserId,
  defaultConversationScope,
  isCollapsed,
  onArchiveFilterChange,
  onCreateOpenChange,
  onQuickFilterChange,
  onSearchChange,
  quickFilter,
  searchValue,
  wsId,
}: ChatDesktopSidebarProps) {
  const t = useTranslations('chat');
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const showsSites =
    normalizeChatConversationScope(
      searchParams.get('scope'),
      defaultConversationScope
    ) === 'external';

  function showSites(show: boolean) {
    if (show === showsSites) return;
    onCreateOpenChange(false);
    const nextParams = new URLSearchParams(searchParams.toString());
    nextParams.delete('conversationId');
    nextParams.delete('details');
    if (show) nextParams.set('scope', 'external');
    else nextParams.delete('scope');
    const nextQuery = nextParams.toString();
    router.replace(nextQuery ? `${pathname}?${nextQuery}` : pathname, {
      scroll: false,
    });
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {isCollapsed ? null : (
        <div className="grid gap-2 px-2 pt-2">
          <div className="flex items-center gap-1">
            <Input
              aria-label={t('search')}
              onChange={(event) => onSearchChange(event.target.value)}
              placeholder={t('search')}
              startAdornment={<Search />}
              type="search"
              value={searchValue}
            />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  aria-label={t('filter_conversations')}
                  className="shrink-0"
                  size="icon"
                  title={t('filter_conversations')}
                  type="button"
                  variant={
                    showsSites || archiveFilter !== 'active'
                      ? 'secondary'
                      : 'ghost'
                  }
                >
                  <Funnel />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel>{t('archive')}</DropdownMenuLabel>
                <DropdownMenuRadioGroup
                  onValueChange={(value) =>
                    onArchiveFilterChange(
                      value as ChatConversationArchiveFilter
                    )
                  }
                  value={archiveFilter}
                >
                  {ARCHIVE_FILTERS.map((filter) => (
                    <DropdownMenuRadioItem key={filter} value={filter}>
                      {t(`archive_filter_${filter}`)}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
                <DropdownMenuSeparator />
                <DropdownMenuCheckboxItem
                  checked={showsSites}
                  onCheckedChange={(checked) => showSites(checked === true)}
                >
                  <Globe2 className="size-4" />
                  {t('scope_external')}
                </DropdownMenuCheckboxItem>
              </DropdownMenuContent>
            </DropdownMenu>
            {showsSites ? null : (
              <>
                <FriendRequestsButton
                  currentUserId={currentUserId}
                  variant="ghost"
                  wsId={wsId}
                />
                <Button
                  aria-label={t('new_conversation')}
                  className="shrink-0"
                  onClick={() => onCreateOpenChange(true)}
                  size="icon"
                  title={t('new_conversation')}
                  type="button"
                >
                  <Plus />
                </Button>
              </>
            )}
          </div>
          <ToggleGroup
            aria-label={t('filter_conversations')}
            className="justify-start gap-1"
            onValueChange={(value) => {
              // Pressing the chosen filter again keeps it.
              if (value) onQuickFilterChange(value as ChatQuickFilter);
              showSites(false);
            }}
            size="sm"
            type="single"
            value={showsSites ? '' : quickFilter}
          >
            {CHAT_QUICK_FILTERS.map((filter) => (
              <ToggleGroupItem
                className="flex-auto"
                key={filter}
                value={filter}
              >
                {t(`quick_filter_${filter}`)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          {archiveFilter === 'active' ? null : (
            <p className="px-2 text-muted-foreground text-xs">
              {archiveFilter === 'archived'
                ? t('showing_archived_chats')
                : t('showing_all_chats')}
            </p>
          )}
        </div>
      )}
      <ChatSidebarPanel
        archiveFilter={archiveFilter}
        closeOnMobile={closeOnMobile}
        createOpen={createOpen}
        currentUserId={currentUserId}
        defaultConversationScope={defaultConversationScope}
        enableRootIntegrations
        isCollapsed={isCollapsed}
        onCreateOpenChange={onCreateOpenChange}
        onSearchChange={onSearchChange}
        searchValue={searchValue}
        singleList={{
          labels: {
            loadFailed: t('conversations_load_failed'),
            loadMore: t('load_more_conversations'),
            noneRecent: t('no_recent_matches'),
            noUnread: t('no_unread_conversations'),
            tryAgain: t('try_again'),
          },
          quickFilter,
        }}
        wsId={wsId}
      />
    </div>
  );
}
