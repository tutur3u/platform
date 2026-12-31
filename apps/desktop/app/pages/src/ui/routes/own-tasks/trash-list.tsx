import { List as ListIcon, ListChecks } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useI18n } from '../../i18n';
import { MOST, type TrashRow } from './calls';
import { deletedText } from './words';

export function TrashList({
  rows,
  now,
  onPutBack,
}: {
  rows: readonly TrashRow[];
  now: Date;
  /** Left out where nothing can be changed. */
  onPutBack?: (row: TrashRow) => void;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  return (
    <div className="space-y-4">
      {(onPutBack || rows.length === 0) && (
        <p className="max-w-prose text-muted-foreground text-sm">
          {t(rows.length > 0 ? 'ownTasks.trashKept' : 'ownTasks.trashEmpty')}
        </p>
      )}
      <ul className="divide-y">
        {rows.map((row) => {
          const Icon = row.kind === 'list' ? ListIcon : ListChecks;
          return (
            <li key={row.id} className="flex min-h-11 items-center gap-3">
              <Icon
                aria-hidden="true"
                className="size-4 shrink-0 text-muted-foreground"
              />
              <span className="min-w-0 flex-1 truncate text-sm">
                {row.name}
              </span>
              <span className="shrink-0 text-muted-foreground text-xs">
                {deletedText(row.deleted_at, i18n, now)}
              </span>
              {onPutBack && (
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={t('ownTasks.putBackName', { name: row.name })}
                  onClick={() => onPutBack(row)}
                >
                  {t('ownTasks.putBack')}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {rows.length >= MOST && (
        <p className="text-muted-foreground text-sm">
          {t('ownTasks.most', { n: MOST.toLocaleString(i18n.language) })}
        </p>
      )}
    </div>
  );
}
