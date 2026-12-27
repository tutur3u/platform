import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { ComponentProps } from 'react';
import { RecordPanel } from '../../components/record-panel';
import { recordSourceQuery } from '../../explorer-api';
import { useI18n } from '../../i18n';
import { graphFocus } from '../../lib/graph-focus';

/** The one place Explorer opens a record. Another record view can replace the panel here if it shows `extra`. */
export function RecordPlace(props: Omit<ComponentProps<typeof RecordPanel>, 'extra' | 'graph'>) {
  return <RecordPanel {...props} graph={props.record && graphFocus([props.record.id])} extra={props.record && <Origin id={props.record.id} />} />;
}

/** Where a record came from, when that is known. */
function Origin({ id }: { id: string }) {
  const { t } = useI18n();
  const query = useQuery(recordSourceQuery(id));
  const source = query.data?.source;
  if (!source) return null;
  const link = 'min-w-0 truncate rounded-sm font-medium text-foreground underline-offset-2 hover:underline';
  return (
    <p className="flex min-w-0 items-center gap-1.5 text-muted-foreground text-sm">
      <span className="shrink-0">{t('ex.fromSource')}</span>
      {source.name !== null ? <Link to="/explorer/sources" search={{ source: source.id }} title={`${source.name}: ${source.item}`} className={link}>{source.name}: {source.item}</Link>
        : <Link to="/explorer/sources" search={source.input ? { input: source.input } : { source: source.id }} title={source.item} className={link}>{source.item || t('ex.byHand')}</Link>}
    </p>
  );
}
