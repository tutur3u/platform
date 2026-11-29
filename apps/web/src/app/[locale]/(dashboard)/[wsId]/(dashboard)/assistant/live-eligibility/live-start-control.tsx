'use client';

import { AudioLines, Lock } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import type { LiveEntryState } from '@/hooks/use-live-eligibility';

/**
 * Live start control. Blocked accounts see a lock and a short reason, and
 * activating it explains the block instead of connecting.
 */
export function LiveStartControl({
  entry,
  onStart,
  variant = 'icon',
}: {
  entry?: LiveEntryState;
  onStart: () => void;
  /** `row` is a full-width labelled 44px row for menus. */
  variant?: 'icon' | 'row';
}) {
  const t = useTranslations('dashboard.voice_assistant');
  if (entry?.status === 'blocked') {
    const reason = t(`live_blocked.short.${entry.eligibility.reason}`);
    return (
      <Button
        variant="ghost"
        size={variant === 'row' ? 'default' : 'sm'}
        className={cn(
          'shrink-0',
          variant === 'row' && 'min-h-11 w-full justify-start'
        )}
        aria-haspopup="dialog"
        aria-label={t('live_blocked.locked_label', { reason })}
        data-live-entry="blocked"
        onClick={onStart}
      >
        <Lock aria-hidden className="size-3.5" />
        <span className="text-muted-foreground text-xs">{reason}</span>
      </Button>
    );
  }
  const checking = entry?.status === 'checking';
  const label = checking ? t('live_blocked.checking') : t('live_mode');
  if (variant === 'row')
    return (
      <Button
        variant="ghost"
        className="min-h-11 w-full justify-start"
        aria-busy={checking || undefined}
        data-live-entry={entry?.status ?? 'eligible'}
        disabled={checking}
        onClick={onStart}
      >
        <AudioLines
          aria-hidden
          className={cn(
            'size-4',
            checking && 'animate-pulse motion-reduce:animate-none'
          )}
        />
        {label}
      </Button>
    );
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          size="icon"
          variant="ghost"
          className="size-9 shrink-0"
          aria-busy={checking || undefined}
          aria-label={label}
          data-live-entry={entry?.status ?? 'eligible'}
          disabled={checking}
          onClick={onStart}
        >
          <AudioLines
            aria-hidden
            className={cn(
              'size-4',
              checking && 'animate-pulse motion-reduce:animate-none'
            )}
          />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
