import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Waypoints } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import type { ComponentProps } from 'react';
import { RecordPanel } from '../../components/record-panel';
import { recordSourceQuery } from '../../explorer-api';
import { useI18n } from '../../i18n';
import { graphFocus } from '../../lib/graph-focus';

/** The one place Explorer opens a record. Another record view can replace the panel here if it shows `extra`. */
export function RecordPlace(props: Omit<ComponentProps<typeof RecordPanel>, 'extra'>) {
  return <RecordPanel {...props} extra={props.record && <Origin id={props.record.id} />} />;
}

/** Where a record came from, and the way to it in Graph. */
function Origin({ id }: { id: string }) {
  const { t } = useI18n();
  const query = useQuery(recordSourceQuery(id));
  const focus = graphFocus([id]);
  const source = query.data?.source;
  if (!source && !focus) return null;
  const link = 'min-w-0 truncate rounded-sm font-medium text-foreground underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
  return (
    <div className="flex min-w-0 items-center justify-between gap-3 text-muted-foreground text-sm">
      {source && (
        <p className="flex min-w-0 items-center gap-1.5">
          <span className="shrink-0">{t('ex.fromSource')}</span>
          {source.name !== null ? <Link to="/explorer/sources" search={{ source: source.id }} title={`${source.name}: ${source.item}`} className={link}>{source.name}: {source.item}</Link>
            : <Link to="/explorer/sources" search={source.input ? { input: source.input } : { source: source.id }} title={source.item} className={link}>{source.item || t('ex.byHand')}</Link>}
        </p>
      )}
      {focus && <Button asChild size="sm" variant="outline" className="ml-auto shrink-0"><Link to="/graph" search={focus}><Waypoints aria-hidden="true" />{t('ex.showInGraph')}</Link></Button>}
    </div>
  );
}
