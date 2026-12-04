'use client';

import { Sparkles, Trash2, X } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import type { CallChatMessage } from '../lib/call-state';

/** A room system line (Mira on or off, a cleared chat): one quiet row that can be dismissed. */
export function ChatSystemLine({
  notice,
  system,
  onDismiss,
}: {
  notice?: CallChatMessage['notice'];
  system?: CallChatMessage['system'];
  onDismiss: () => void;
}) {
  const t = useTranslations('meet.mira_consent');
  const tc = useTranslations('meet.call');
  const Icon = system ? Trash2 : Sparkles;
  return (
    // The chat list is the live region; a role here would announce it twice.
    <div className="flex items-center gap-2 rounded-xl bg-muted/40 py-1 ps-2.5 pe-1 text-muted-foreground text-xs">
      <Icon aria-hidden className="size-4 shrink-0" />
      <span className="min-w-0 flex-1 text-pretty">
        {system
          ? system.by
            ? tc('chat_cleared_by', { name: system.by })
            : tc('chat_cleared')
          : notice?.kind === 'mira.on'
            ? t('indicator_on', { name: notice.by ?? '' })
            : t('system_off')}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-6 shrink-0 pointer-coarse:size-9"
        aria-label={t('dismiss_line')}
        onClick={onDismiss}
      >
        <X aria-hidden className="size-4" />
      </Button>
    </div>
  );
}
