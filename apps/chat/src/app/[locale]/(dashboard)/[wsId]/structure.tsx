'use client';

import { Plus, Search } from '@tuturuuu/icons';
import type { ChatConversation } from '@tuturuuu/internal-api';
import { SidebarStructure } from '@tuturuuu/satellite/sidebar-structure';
import { Button } from '@tuturuuu/ui/button';
import { ChatConversationFilterMenu } from '@tuturuuu/ui/chat/chat-sidebar';
import { ChatSidebarPanel } from '@tuturuuu/ui/chat/chat-sidebar-panel';
import { FriendRequestsButton } from '@tuturuuu/ui/chat/friend-requests-button';
import {
  CHAT_CONVERSATION_TYPE_FILTERS,
  type ChatConversationArchiveFilter,
  type ChatConversationScope,
  type ChatQuickFilter,
  normalizeChatConversationScope,
} from '@tuturuuu/ui/chat/utils';
import type { NavLink } from '@tuturuuu/ui/custom/navigation';
import { useInDesktopShell } from '@tuturuuu/ui/hooks/use-desktop-shell';
import { Input } from '@tuturuuu/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  type Dispatch,
  type ReactNode,
  type SetStateAction,
  useEffect,
  useState,
} from 'react';
import { TTR_URL } from '@/constants/common';
import { ChatContextRail } from './chat-context-rail';
import { ChatDesktopSidebar } from './chat-desktop-sidebar';
import { ChatScopeTabs } from './chat-scope-tabs';
import { WorkspaceSelect } from './workspace-select';

const AGENT_DETAILS_AUTO_COLLAPSE_WIDTH = 1400;

interface StructureProps {
  actions: ReactNode;
  children: ReactNode;
  currentUserId: string;
  defaultConversationScope: ChatConversationScope;
  defaultCollapsed: boolean;
  disableCreateNewWorkspace?: boolean;
  links: (NavLink | null)[];
  notificationPopover: ReactNode;
  userPopover: ReactNode;
  workspace: { tier?: string | null } | null;
  wsId: string;
}

export function Structure({
  actions,
  children,
  currentUserId,
  defaultConversationScope,
  defaultCollapsed = false,
  notificationPopover,
  userPopover,
  workspace,
  wsId,
}: StructureProps) {
  const inDesktopShell = useInDesktopShell();
  const [searchValue, setSearchValue] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [archiveFilter, setArchiveFilter] =
    useState<ChatConversationArchiveFilter>('active');
  // Kept here: the sidebar's content is built anew when it folds or opens.
  const [quickFilter, setQuickFilter] = useState<ChatQuickFilter>('all');
  const [selectedTypes, setSelectedTypes] = useState<
    ChatConversation['type'][]
  >([...CHAT_CONVERSATION_TYPE_FILTERS]);

  function toggleConversationType(type: ChatConversation['type']) {
    setSelectedTypes((current) => {
      if (current.includes(type)) {
        const next = current.filter((item) => item !== type);
        return next.length > 0 ? next : current;
      }

      return [...current, type];
    });
  }

  return (
    <SidebarStructure
      actions={actions}
      appId="chat"
      notificationPopover={notificationPopover}
      brandActions={
        inDesktopShell ? undefined : (
          <ChatHeaderActions
            archiveFilter={archiveFilter}
            currentUserId={currentUserId}
            defaultConversationScope={defaultConversationScope}
            onArchiveFilterChange={setArchiveFilter}
            onCreate={() => setCreateOpen(true)}
            onSearchChange={setSearchValue}
            onTypeToggle={toggleConversationType}
            searchValue={searchValue}
            selectedTypes={selectedTypes}
            wsId={wsId}
          />
        )
      }
      brandHref={TTR_URL}
      defaultCollapsed={defaultCollapsed}
      links={[]}
      sidebarContentAfter={({
        closeOnMobile,
        expandSidebar,
        isCollapsed,
        setIsCollapsed,
      }) => (
        <ChatResponsiveSidebar
          archiveFilter={archiveFilter}
          closeOnMobile={closeOnMobile}
          createOpen={createOpen}
          currentUserId={currentUserId}
          defaultConversationScope={defaultConversationScope}
          expandSidebar={expandSidebar}
          inDesktopShell={inDesktopShell}
          isCollapsed={isCollapsed}
          onArchiveFilterChange={setArchiveFilter}
          onCreateOpenChange={setCreateOpen}
          onQuickFilterChange={setQuickFilter}
          onSearchChange={setSearchValue}
          quickFilter={quickFilter}
          searchValue={searchValue}
          selectedTypes={selectedTypes}
          setIsCollapsed={setIsCollapsed}
          wsId={wsId}
        />
      )}
      sidebarDesktopWidth="17.5rem"
      sidebarExpandedWidth="22rem"
      sidebarHeaderClassName="border-foreground/10 border-b"
      sidebarHeaderHeight="4rem"
      upgradeExternal
      upgradeHref={`${TTR_URL}/${wsId}/billing`}
      userPopover={userPopover}
      workspace={workspace}
      workspaceSelect={
        inDesktopShell
          ? ({ isCollapsed, standalone }) => (
              <WorkspaceSelect
                hideLeading={isCollapsed}
                standalone={standalone}
                wsId={wsId}
              />
            )
          : undefined
      }
      wsId={wsId}
    >
      {children}
    </SidebarStructure>
  );
}

function ChatResponsiveSidebar({
  archiveFilter,
  closeOnMobile,
  createOpen,
  currentUserId,
  defaultConversationScope,
  expandSidebar,
  inDesktopShell,
  isCollapsed,
  onArchiveFilterChange,
  onCreateOpenChange,
  onQuickFilterChange,
  onSearchChange,
  quickFilter,
  searchValue,
  selectedTypes,
  setIsCollapsed,
  wsId,
}: {
  archiveFilter: ChatConversationArchiveFilter;
  closeOnMobile?: () => void;
  createOpen: boolean;
  currentUserId: string;
  defaultConversationScope: ChatConversationScope;
  expandSidebar?: () => void;
  inDesktopShell: boolean;
  isCollapsed: boolean;
  onArchiveFilterChange: (filter: ChatConversationArchiveFilter) => void;
  onCreateOpenChange: (open: boolean) => void;
  onQuickFilterChange: (filter: ChatQuickFilter) => void;
  onSearchChange: (value: string) => void;
  quickFilter: ChatQuickFilter;
  searchValue: string;
  selectedTypes: ChatConversation['type'][];
  setIsCollapsed?: Dispatch<SetStateAction<boolean>>;
  wsId: string;
}) {
  useEffect(() => {
    if (!setIsCollapsed) return;

    const maybeCollapseForAgentDetails = () => {
      const agentDetailsOpen = document.querySelector(
        '[data-chat-agent-details-sidebar="true"]'
      );

      if (
        agentDetailsOpen &&
        window.innerWidth < AGENT_DETAILS_AUTO_COLLAPSE_WIDTH
      ) {
        setIsCollapsed(true);
      }
    };

    maybeCollapseForAgentDetails();

    window.addEventListener('resize', maybeCollapseForAgentDetails);

    const observer = new MutationObserver(maybeCollapseForAgentDetails);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
    });

    return () => {
      window.removeEventListener('resize', maybeCollapseForAgentDetails);
      observer.disconnect();
    };
  }, [setIsCollapsed]);

  if (inDesktopShell) {
    return (
      <ChatDesktopSidebar
        archiveFilter={archiveFilter}
        closeOnMobile={closeOnMobile}
        createOpen={createOpen}
        currentUserId={currentUserId}
        defaultConversationScope={defaultConversationScope}
        isCollapsed={isCollapsed}
        onArchiveFilterChange={onArchiveFilterChange}
        onCreateOpenChange={onCreateOpenChange}
        onQuickFilterChange={onQuickFilterChange}
        onSearchChange={onSearchChange}
        quickFilter={quickFilter}
        searchValue={searchValue}
        wsId={wsId}
      />
    );
  }

  if (isCollapsed) {
    return (
      <ChatContextRail
        collapsed
        closeOnMobile={closeOnMobile}
        defaultConversationScope={defaultConversationScope}
        onExpand={expandSidebar}
        wsId={wsId}
      />
    );
  }

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden">
      <ChatContextRail
        closeOnMobile={closeOnMobile}
        defaultConversationScope={defaultConversationScope}
        wsId={wsId}
      />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <div className="border-b p-2">
          <ChatScopeTabs
            defaultScope={defaultConversationScope}
            onScopeChange={() => onCreateOpenChange(false)}
          />
        </div>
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
          selectedTypes={selectedTypes}
          wsId={wsId}
        />
      </div>
    </div>
  );
}

function ChatHeaderActions({
  archiveFilter,
  currentUserId,
  defaultConversationScope,
  onArchiveFilterChange,
  onCreate,
  onSearchChange,
  onTypeToggle,
  searchValue,
  selectedTypes,
  wsId,
}: {
  archiveFilter: ChatConversationArchiveFilter;
  currentUserId: string;
  defaultConversationScope: ChatConversationScope;
  onArchiveFilterChange: (filter: ChatConversationArchiveFilter) => void;
  onCreate: () => void;
  onSearchChange: (value: string) => void;
  onTypeToggle: (type: ChatConversation['type']) => void;
  searchValue: string;
  selectedTypes: ChatConversation['type'][];
  wsId: string;
}) {
  const t = useTranslations('chat');
  const searchParams = useSearchParams();
  const [searchOpen, setSearchOpen] = useState(false);
  const conversationScope = normalizeChatConversationScope(
    searchParams.get('scope'),
    defaultConversationScope
  );

  return (
    <div className="ml-auto flex shrink-0 items-center gap-1">
      <Popover onOpenChange={setSearchOpen} open={searchOpen}>
        <PopoverTrigger asChild>
          <Button
            aria-label={t('search')}
            className="h-9 w-9 shrink-0"
            data-active={searchValue.trim() ? true : undefined}
            size="icon"
            type="button"
            variant={searchValue.trim() ? 'secondary' : 'outline'}
          >
            <Search className="size-4" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-72 p-2">
          <div className="relative">
            <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              autoFocus
              className="h-9 pl-9"
              onChange={(event) => onSearchChange(event.target.value)}
              placeholder={t('search_placeholder')}
              value={searchValue}
            />
          </div>
        </PopoverContent>
      </Popover>
      <ChatConversationFilterMenu
        archiveFilter={archiveFilter}
        className="h-9 w-9 shrink-0"
        onArchiveFilterChange={onArchiveFilterChange}
        onTypeToggle={onTypeToggle}
        selectedTypes={selectedTypes}
      />
      {conversationScope === 'personal' ? (
        <FriendRequestsButton
          className="h-9 w-9"
          currentUserId={currentUserId}
          wsId={wsId}
        />
      ) : null}
      {conversationScope === 'external' ? null : (
        <Button
          aria-label={t('new_conversation')}
          className="h-9 w-9 shrink-0"
          onClick={onCreate}
          size="icon"
          type="button"
        >
          <Plus className="size-4" />
        </Button>
      )}
    </div>
  );
}
