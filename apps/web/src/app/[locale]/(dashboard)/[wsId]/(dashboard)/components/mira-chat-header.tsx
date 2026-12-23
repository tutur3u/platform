'use client';

import {
  Download,
  Ellipsis,
  Eye,
  Maximize2,
  MessageSquarePlus,
  Minimize2,
  PanelBottomOpen,
} from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { useInDesktopShell } from '@tuturuuu/ui/hooks/use-desktop-shell';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { cn } from '@tuturuuu/utils/format';
import type { ReactNode } from 'react';
import { useState } from 'react';

interface MiraChatHeaderProps {
  hasMessages: boolean;
  hotkeyLabels: {
    export: string;
    fullscreen: string;
    newChat: string;
    viewOnly: string;
  };
  /** The desktop app's Home greets here, where a conversation has its buttons. */
  greeting?: ReactNode;
  isFullscreen?: boolean;
  modeControl?: ReactNode;
  onExportChat: () => void;
  onNewConversation: () => void;
  onToggleFullscreen?: () => void;
  onToggleViewOnly: () => void;
  t: (...args: any[]) => string;
  viewOnly: boolean;
  workspaceContextBadge?: ReactNode;
}

export function MiraChatHeader({
  greeting,
  hasMessages,
  hotkeyLabels,
  isFullscreen,
  modeControl,
  onExportChat,
  onNewConversation,
  onToggleFullscreen,
  onToggleViewOnly,
  t,
  viewOnly,
  workspaceContextBadge,
}: MiraChatHeaderProps) {
  const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);
  const inDesktopShell = useInDesktopShell();

  return (
    <div
      data-mira-chat-header=""
      className={cn(
        'flex min-w-0 items-center justify-between gap-1 pb-1 sm:flex-wrap sm:gap-2 sm:pb-2',
        greeting && 'px-1 sm:px-4'
      )}
    >
      {/* Left: workspace context badge */}
      <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden sm:flex-none">
        {greeting}
        {workspaceContextBadge}
        {modeControl}
      </div>

      {/* Right: actions */}
      <div className="flex shrink-0 items-center gap-0.5 sm:max-w-full sm:flex-wrap sm:gap-1">
        {!greeting && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="size-11 sm:size-8"
                onClick={onNewConversation}
                aria-label={t('new_conversation')}
              >
                <MessageSquarePlus className="h-4 w-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              {`${t('new_conversation')} (${hotkeyLabels.newChat})`}
            </TooltipContent>
          </Tooltip>
        )}

        {/* More actions */}
        <Tooltip open={isMoreMenuOpen ? false : undefined}>
          <DropdownMenu open={isMoreMenuOpen} onOpenChange={setIsMoreMenuOpen}>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  className="size-11 sm:h-8 sm:w-auto"
                  aria-label={t('more_actions')}
                >
                  <Ellipsis className="h-4 w-4" />
                  <span className="hidden text-xs sm:inline">
                    {t('more_actions')}
                  </span>
                </Button>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent>{t('more_actions')}</TooltipContent>
            <DropdownMenuContent
              align="end"
              className="w-56 max-sm:[&_[role=menuitem]]:min-h-11"
            >
              {hasMessages && (
                <DropdownMenuItem
                  onSelect={() => {
                    onExportChat();
                    setIsMoreMenuOpen(false);
                  }}
                >
                  <Download className="h-4 w-4" />
                  {t('export_chat')}
                  <span className="ml-auto text-muted-foreground text-xs">
                    {hotkeyLabels.export}
                  </span>
                </DropdownMenuItem>
              )}
              {/* The desktop app's message box has no toolbar to put away. */}
              {!inDesktopShell && (
                <DropdownMenuItem
                  disabled={!hasMessages}
                  onSelect={() => {
                    onToggleViewOnly();
                    setIsMoreMenuOpen(false);
                  }}
                >
                  {viewOnly ? (
                    <PanelBottomOpen className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                  {viewOnly ? t('show_input_panel') : t('view_only')}
                  <span className="ml-auto text-muted-foreground text-xs">
                    {hotkeyLabels.viewOnly}
                  </span>
                </DropdownMenuItem>
              )}
              {onToggleFullscreen && (
                <>
                  {(hasMessages || !inDesktopShell) && (
                    <DropdownMenuSeparator />
                  )}
                  <DropdownMenuItem
                    onSelect={() => {
                      onToggleFullscreen();
                      setIsMoreMenuOpen(false);
                    }}
                  >
                    {isFullscreen ? (
                      <Minimize2 className="h-4 w-4" />
                    ) : (
                      <Maximize2 className="h-4 w-4" />
                    )}
                    {isFullscreen ? t('exit_fullscreen') : t('fullscreen')}
                    <span className="ml-auto text-muted-foreground text-xs">
                      {hotkeyLabels.fullscreen}
                    </span>
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </Tooltip>
      </div>
    </div>
  );
}
