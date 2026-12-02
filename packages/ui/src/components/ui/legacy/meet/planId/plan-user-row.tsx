'use client';

import { Loader2, ShieldCheck, Trash2 } from '@tuturuuu/icons';
import type { PlanUser } from '@tuturuuu/types/primitives/MeetTogetherPlan';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';

interface PlanUserRowProps {
  user: PlanUser;
  selected: boolean;
  previewed: boolean;
  removing: boolean;
  canRemove: boolean;
  onToggle: () => void;
  onPreview: () => void;
  onPreviewEnd: () => void;
  onRemove: () => void;
}

/** One participant: toggles the grid filter, with a creator-only remove action beside it. */
export function PlanUserRow({
  user,
  selected,
  previewed,
  removing,
  canRemove,
  onToggle,
  onPreview,
  onPreviewEnd,
  onRemove,
}: PlanUserRowProps) {
  const t = useTranslations('meet-together-plan-details');

  return (
    <li
      className={cn(
        'flex items-center gap-1 pr-2 transition-colors',
        selected ? 'bg-accent' : previewed ? 'bg-accent/50' : undefined
      )}
    >
      <button
        type="button"
        aria-pressed={selected}
        className="flex min-w-0 flex-1 items-center justify-between gap-3 px-4 py-3 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={onToggle}
        onMouseEnter={onPreview}
        onMouseLeave={onPreviewEnd}
      >
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate font-medium">{user.display_name}</span>
          {user.is_guest ? (
            <Badge variant="secondary">{t('guest')}</Badge>
          ) : (
            <ShieldCheck
              aria-hidden
              className="size-3.5 shrink-0 text-muted-foreground"
            />
          )}
        </span>
        <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
          {user.timeblock_count} {t('timeblocks')}
        </span>
      </button>
      {canRemove ? (
        <Button
          variant="muted"
          size="icon"
          onClick={onRemove}
          disabled={removing}
          aria-label={`${t('remove_user')}: ${user.display_name}`}
        >
          {removing ? <Loader2 className="animate-spin" /> : <Trash2 />}
        </Button>
      ) : null}
    </li>
  );
}
