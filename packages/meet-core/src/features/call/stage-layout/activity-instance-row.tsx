'use client';

import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Ellipsis,
  PencilLine,
  Trash2,
} from '@tuturuuu/icons';
import type { MeetActivityInstance } from '@tuturuuu/internal-api/meet-call';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { Input } from '@tuturuuu/ui/input';
import { cn } from '@tuturuuu/utils/format';
import { useFormatter, useNow, useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';

export type InstanceRowActions = {
  switchTo: () => void;
  rename: (title: string) => void;
  duplicate: () => void;
  moveUp?: () => void;
  moveDown?: () => void;
  archive?: () => void;
};

/**
 * One saved deck in the picker: its name, card count, last edit and room
 * progress, with the manager's actions in a menu. Renaming edits in place.
 */
export function ActivityInstanceRow({
  item,
  current,
  deck,
  count,
  progress,
  canManage,
  disabled,
  actions,
}: {
  item: MeetActivityInstance;
  current: boolean;
  deck: boolean;
  count: number | null;
  progress: string | null;
  canManage: boolean;
  disabled: boolean;
  actions: InstanceRowActions;
}) {
  const t = useTranslations('meet.call.activity_instances');
  const format = useFormatter();
  const now = useNow({ updateInterval: 60_000 });
  const [renaming, setRenaming] = useState(false);
  const [title, setTitle] = useState(item.title);

  if (renaming) {
    const submit = (event: FormEvent) => {
      event.preventDefault();
      actions.rename(title);
      setRenaming(false);
    };
    return (
      <form onSubmit={submit} className="flex items-center gap-1.5 px-1 py-1">
        <div className="min-w-0 flex-1">
          <Input
            autoFocus
            value={title}
            maxLength={120}
            aria-label={t('rename_label', { title: item.title })}
            placeholder={t(
              deck ? 'deck_new_name_placeholder' : 'new_name_placeholder'
            )}
            onChange={(event) => setTitle(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.stopPropagation();
                setRenaming(false);
              }
            }}
          />
        </div>
        <Button
          type="submit"
          size="icon"
          variant="ghost"
          aria-label={t('rename_save')}
          disabled={!title.trim()}
        >
          <Check aria-hidden="true" />
        </Button>
      </form>
    );
  }

  const details = [
    count !== null ? t('deck_card_count', { count }) : null,
    t('edited', {
      time: format.relativeTime(new Date(item.updatedAt), now),
    }),
    progress,
  ].filter(Boolean);

  return (
    <div
      className={cn(
        'flex items-center gap-1 rounded-lg pr-1 transition-colors',
        current ? 'bg-accent' : 'hover:bg-accent/60'
      )}
    >
      <button
        type="button"
        aria-current={current ? 'true' : undefined}
        disabled={disabled || (!canManage && !current)}
        onClick={actions.switchTo}
        className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left text-foreground text-xs disabled:opacity-60"
      >
        <span className="min-w-0 flex-1">
          <span
            data-instance-title=""
            className={cn('block truncate', current && 'font-medium')}
          >
            {item.title}
          </span>
          <span className="block truncate text-muted-foreground tabular-nums">
            {details.join(' · ')}
          </span>
        </span>
        {current && <Badge variant="secondary">{t('room_showing')}</Badge>}
      </button>
      {canManage && deck && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              disabled={disabled}
              aria-label={t('deck_actions', { title: item.title })}
            >
              <Ellipsis aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              onSelect={() => {
                setTitle(item.title);
                setRenaming(true);
              }}
            >
              <PencilLine aria-hidden="true" />
              {t('rename')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={actions.duplicate}>
              <Copy aria-hidden="true" />
              {t('duplicate')}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!actions.moveUp}
              onSelect={actions.moveUp}
            >
              <ArrowUp aria-hidden="true" />
              {t('move_up')}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!actions.moveDown}
              onSelect={actions.moveDown}
            >
              <ArrowDown aria-hidden="true" />
              {t('move_down')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              disabled={!actions.archive}
              onSelect={actions.archive}
            >
              <Trash2 aria-hidden="true" />
              {t(actions.archive ? 'archive' : 'archive_current_disabled')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
