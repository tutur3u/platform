import { useNavigate } from '@tanstack/react-router';
import { Database, Filter, Sparkles, Waypoints } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useI18n } from '../i18n';

/**
 * Why the graph shows nothing: no records at all, records hidden by the current filters, or
 * records that no link joins yet.
 */
export type GraphEmptyReason =
  | { kind: 'noRecords' }
  | { kind: 'collectionEmpty'; onShowAll: () => void }
  | { kind: 'filtered'; hidden: number; onShowAll: () => void };

export function GraphEmpty({ reason }: { reason: GraphEmptyReason }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const Icon = reason.kind === 'noRecords' ? Database : Filter;
  return (
    <div
      className="flex min-h-96 flex-1 flex-col items-center justify-center gap-2 rounded-lg border border-dashed p-8 text-center"
      data-graph-empty={reason.kind}
    >
      <Icon className="size-8 text-muted-foreground" aria-hidden="true" />
      <p className="font-medium">{t(reason.kind === 'filtered' ? 'graph.empty.nothing' : `graph.empty.${reason.kind}`)}</p>
      {reason.kind === 'noRecords' ? (
        <>
          <p className="max-w-sm text-muted-foreground text-sm">{t('graph.empty.noRecordsHint')}</p>
          <Button size="sm" className="mt-2" onClick={() => void navigate({ to: '/data' })}>
            <Database aria-hidden="true" />
            {t('data.title')}
          </Button>
        </>
      ) : (
        <Button size="sm" variant="outline" className="mt-2" onClick={reason.onShowAll}>
          <Waypoints aria-hidden="true" />
          {reason.kind === 'filtered' ? t('graph.showAll', { n: reason.hidden }) : t('graph.allCollections')}
        </Button>
      )}
    </div>
  );
}

/** Over a graph of records with no saved links: what links are, and a way to see likely ones. */
export function UnlinkedNotice({ onReview }: { onReview: () => void }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2 text-sm" role="status">
      <p className="text-muted-foreground">{t('graph.unlinked')}</p>
      <Button size="sm" variant="outline" onClick={onReview}>
        <Sparkles aria-hidden="true" />
        {t('graph.seeSuggested')}
      </Button>
    </div>
  );
}
