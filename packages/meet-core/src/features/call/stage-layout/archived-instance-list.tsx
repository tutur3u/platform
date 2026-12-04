'use client';

import { RotateCcw } from '@tuturuuu/icons';
import type { MeetActivityInstance } from '@tuturuuu/internal-api/meet-call';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';

/**
 * Archived decks under the deck list. They keep their cards and still count
 * toward the series limit, so each one can be restored to the list.
 */
export function ArchivedInstanceList({
  archived,
  count,
  disabled,
  onRestore,
}: {
  archived: MeetActivityInstance[];
  count: (item: MeetActivityInstance) => number | null;
  disabled: boolean;
  onRestore: (instanceId: string) => void;
}) {
  const t = useTranslations('meet.call.activity_instances');
  if (archived.length === 0) return null;
  return (
    <section className="space-y-1 border-border border-t pt-2">
      <div className="flex items-center justify-between gap-2 px-1">
        <p className="font-medium text-muted-foreground text-xs">
          {t('archived_list_title')}
        </p>
        <span className="text-muted-foreground text-xs tabular-nums">
          {archived.length}
        </span>
      </div>
      <ul className="max-h-40 space-y-0.5 overflow-y-auto">
        {archived.map((item) => {
          const cards = count(item);
          return (
            <li
              key={item.id}
              className="flex items-center gap-2 rounded-lg py-1 pr-1 pl-2"
            >
              <span className="min-w-0 flex-1 text-muted-foreground text-xs">
                <span data-archived-title="" className="block truncate">
                  {item.title}
                </span>
                {cards !== null && (
                  <span className="block truncate tabular-nums">
                    {t('deck_card_count', { count: cards })}
                  </span>
                )}
              </span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={disabled}
                aria-label={t('restore_label', { title: item.title })}
                onClick={() => onRestore(item.id)}
              >
                <RotateCcw aria-hidden="true" />
                {t('restore')}
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
