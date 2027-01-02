import { useQuery } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import type { Fields } from '../../../../../src/shared/places/contract';
import { ask, tasksKey } from './calls';
import { Loading } from '../../components/loading';
import { useI18n } from '../../i18n';
import { type Card, fleetOf } from './fleet';

type Props = {
  card: Card;
  place: string;
  onOpen(id: string): void;
};

export function FleetDetail({ card: { task, fleet }, place, onOpen }: Props) {
  const { t, language } = useI18n();
  const { board } = fleet;
  const request = useQuery({
    queryKey: [...tasksKey, place, 'fleet-task', board, task.list, task.id],
    queryFn: () => ask<Fields>(place, 'fleetTask', {
      task: task.id, board, list: task.list,
    }),
    staleTime: Infinity,
    gcTime: 0, retry: false, refetchOnWindowFocus: false,
    refetchOnReconnect: false, networkMode: 'always',
  });
  if (request.isPending)
    return <Loading className="my-4" srLabel={t('ownHome.loading')} />;
  const fields = request.data;
  if (!fields || request.isError) return (
    <p role="status" className="p-4 text-sm">{t('fleet.unavailable')}</p>
  );
  const current = fleetOf({ ...fields, board });
  const unknown = t('fleet.unknown');
  const values = [
    [t('fleet.owner'), current?.owner || unknown],
    [t('fleet.updated'), current?.updated != null
      ? new Date(current.updated).toLocaleString(language) : unknown],
    [t('fleet.evidence'), typeof fields.evidence === 'number'
      ? [t('fleet.links', { n: fields.evidence }), fields.references].filter(Boolean).join(' · ')
      : unknown],
    [t('fleet.needs'), current?.needs == null ? unknown
      : current.needs ? String(fields.reason || t('fleet.check')) : t('fleet.none')],
  ];
  if (current?.blocked && typeof fields.blocker === 'string' && fields.blocker)
    values.push([t('fleet.blocked'), fields.blocker]);
  return (
    <div aria-busy={request.isFetching} className="space-y-3 px-4 pt-3 pb-4 sm:pl-9">
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        {values.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-muted-foreground text-xs">{label}</dt>
            <dd className="wrap-anywhere">{value}</dd>
          </div>
        ))}
      </dl>
      <Button size="sm" variant="outline" onClick={() => onOpen(task.id)}>
        {t('fleet.openTask')}
      </Button>
    </div>
  );
}
