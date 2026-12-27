import { useQuery } from '@tanstack/react-query';
import { Pause } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { useEffect, useState } from 'react';
import type { RemovalPlan } from '../../../mind/import-removal';
import { ApiError, api } from '../../api';
import { useMindAction } from '../../mind-api';
import { useImportWords } from './import-parts';

/**
 * What goes and what stays, counted while the question is open. `run` sends what the person sees. When that is not what
 * would be deleted by then, the server deletes nothing, the new numbers are shown and `run` gives false.
 */
export function useRemoval(id: string, open: boolean) {
  const [changed, setChanged] = useState(false);
  const { data, error, refetch } = useQuery({
    queryKey: ['mind', 'import', id, 'removal'], queryFn: () => api<RemovalPlan>(`/api/mind/sources/${encodeURIComponent(id)}/removal`),
    enabled: open, refetchInterval: 2_000, staleTime: 0, gcTime: 0, retry: false,
  });
  useEffect(() => { if (!open) setChanged(false); }, [open]);
  const run = async (send: (seen: string) => Promise<unknown>) => {
    try {
      await send(data!.token);
      return true;
    } catch (failed) {
      if (!(failed instanceof ApiError && failed.code === 'import_changed')) throw failed;
      setChanged(true);
      await refetch();
      return false;
    }
  };
  return { plan: data, error, changed, ready: Boolean(data && !data.reading), run };
}

export function RemovalNumbers({ id, removal: { plan, error, changed } }: { id: string; removal: ReturnType<typeof useRemoval> }) {
  const { t, number, records, links, errorMessage } = useImportWords();
  const action = useMindAction();
  if (!plan) return error ? <p role="alert" className="text-destructive text-sm">{errorMessage(error)}</p> : <Skeleton className="h-16 w-full rounded-md" />;
  const names = plan.keeps.map((record) => record.title).join(', ');
  return (
    <div className="space-y-2 rounded-md border bg-muted p-3 text-sm">
      {changed && <p role="alert" className="font-medium">{t('undo.changed')}</p>}
      <div aria-live="polite" className="space-y-2">
        <p className="font-medium">{plan.deleted === 0 ? t('undo.goesNone') : plan.links ? t('undo.goesLinks', { records: records(plan.deleted), links: links(plan.links) }) : t('undo.goes', { records: records(plan.deleted) })}</p>
        {plan.kept > 0 && <div>
          <p>{t('undo.stays', { n: number(plan.kept) })}</p>
          <p className="line-clamp-2 text-muted-foreground text-xs [overflow-wrap:anywhere]">{plan.kept > plan.keeps.length ? t('read.names', { names, n: number(plan.kept - plan.keeps.length) }) : names}</p>
        </div>}
      </div>
      {plan.reading && <div className="flex flex-wrap items-center gap-2 border-t pt-2">
        <p className="min-w-0 flex-1 basis-48">{t('undo.reading')}</p>
        <Button size="sm" variant="outline" disabled={action.isPending} onClick={() => action.mutate({ path: `sources/${id}`, method: 'PATCH', body: { paused: true } })}><Pause aria-hidden="true" />{t('auto.pause')}</Button>
      </div>}
    </div>
  );
}
