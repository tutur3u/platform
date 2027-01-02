import { useQuery } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { useState } from 'react';
import { Loading } from '../../components/loading';
import { useI18n } from '../../i18n';
import { type Place, tasksKey } from './calls';
import { type Compared, compared } from './compare';
import { dueText, reasonOf } from './words';

/** What a move of this Mac's tasks to this workspace would do. It moves nothing. */
export function CompareTasks({ place, name }: { place: Place; name: string }) {
  const { t } = useI18n();
  const [isOpen, setOpen] = useState(false);
  const { data, isError, error, isFetching, refetch } = useQuery({
    queryKey: [...tasksKey, place, 'compared'],
    enabled: isOpen,
    ...{ gcTime: 0, staleTime: 0, retry: false },
    queryFn: () => compared(place),
  });
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
        {t('ownTasks.compare')}
      </Button>
      <Dialog open={isOpen} onOpenChange={setOpen}>
        <DialogContent>
          <DialogTitle>{t('ownTasks.compareTitle', { name })}</DialogTitle>
          <DialogDescription>{t('ownTasks.compareHint')}</DialogDescription>
          {isFetching || data?.isLoading ? (
            <Loading />
          ) : isError ? (
            // Older numbers would look like those of now.
            <div role="alert" className="space-y-3 text-sm">
              <p>{reasonOf(error, t)}</p>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void refetch()}
              >
                {t('app.retry')}
              </Button>
            </div>
          ) : (
            data && <Numbers {...data} />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

export function Numbers({
  goes,
  there,
  unclear,
  family,
  done,
  isPart,
}: Compared) {
  const { t, language } = useI18n();
  const now = new Date();
  const all = [
    ['ownTasks.compareGoes', goes],
    ['ownTasks.compareThere', there],
    ['ownTasks.compareUnclear', unclear.length],
    ['ownTasks.compareFamily', family],
    ['ownTasks.compareDone', done],
  ] as const;
  return (
    <div className="space-y-4 text-sm">
      {isPart && <p role="status">{t('ownTasks.comparePart')}</p>}
      <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-2">
        {all.map(([words, count]) => (
          <div key={words} className="contents">
            <dt>{t(words)}</dt>
            <dd className="text-right font-medium tabular-nums">
              {count.toLocaleString(language)}
            </dd>
          </div>
        ))}
      </dl>
      {unclear.length > 0 && (
        <section className="space-y-2">
          <h3 className="font-medium">{t('ownTasks.compareWhich')}</h3>
          <ul className="max-h-48 divide-y overflow-y-auto">
            {unclear.map(({ id, isDoneThere, ...task }) => (
              <li key={id} className="flex gap-3 py-1.5">
                <span className="min-w-0 flex-1 break-words">
                  {task.name}
                  {isDoneThere && (
                    <span className="block text-muted-foreground text-xs">
                      {t('ownTasks.compareDoneThere')}
                    </span>
                  )}
                </span>
                <span className="shrink-0 text-muted-foreground">
                  {dueText(task, { t, language }, now)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
