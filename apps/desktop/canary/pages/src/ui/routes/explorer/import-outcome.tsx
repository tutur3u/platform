import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Button } from '@tuturuuu/ui/button';
import type { ReactNode } from 'react';
import type { ImportOutcome } from '../../../mind/import-outcome';
import type { ImportReport } from '../../../mind/import-report';
import { CollectionIcon } from '../../components/collection-icon';
import { RecordLink } from '../../components/record-link';
import { useI18n } from '../../i18n';
import { collectionsQuery } from '../../queries';
import { Share } from './import-flow';
import { Card, useImportWords } from './import-parts';
import type { ImportSearch } from './search';

/** What the records of these files are connected with, and which records elsewhere they meet most. */
export function ConnectedWith({ outcome: { links, most } }: { outcome: ImportOutcome }) {
  const { t, number, links: words } = useImportWords();
  const { collectionName } = useI18n();
  const collections = useQuery(collectionsQuery).data;
  if (!links.total) return null;
  const rows = [
    ...(links.among ? [{ key: 'among', icon: null, name: t('turn.among'), n: links.among }] : []),
    ...links.to.map(({ collectionId, links: n }) => {
      const collection = collections?.find(({ id }) => id === collectionId);
      return { key: collectionId, icon: <CollectionIcon collection={collection} className="size-3.5 shrink-0 text-muted-foreground" />, name: collection ? collectionName(collection) : t('turn.otherData'), n };
    }),
  ];
  return (
    <Card title={t('turn.with')} hint={words(links.total)}>
      <ul className="space-y-2.5 text-sm">{rows.map((row) => <li key={row.key} className="space-y-1.5">
        <span className="flex items-center gap-1.5">{row.icon}<span className="min-w-0 truncate" title={row.name}>{row.name}</span><span className="ml-auto font-medium tabular-nums">{number(row.n)}</span></span>
        <Share value={row.n} of={links.total} />
      </li>)}</ul>
      {most.length > 0 && <div className="mt-4 space-y-1.5 border-t pt-3">
        <h4 className="text-muted-foreground text-xs">{t('turn.most')}</h4>
        <ul>{most.map(({ record, links: n }) => <li key={record.id} className="flex min-w-0 items-center justify-between gap-3 text-sm"><RecordLink record={record} className="min-h-7" /><span className="shrink-0 text-muted-foreground tabular-nums">{number(n)}</span></li>)}</ul>
      </div>}
    </Card>
  );
}

const ASKED = ['connect', 'duplicate', 'verify'] as const;
/** What still needs a person, only about these files and their records. */
export function StillOpen({ source, outcome: { open }, files, onShow }: { source: string; outcome: ImportOutcome; files: ImportReport['files']; onShow: (part: Partial<ImportSearch>) => void }) {
  const { t, number, state } = useImportWords();
  const lines: { key: string; name: string; n: number; way: ReactNode }[] = [
    ...(['waiting', 'failed'] as const).map((key) => ({ key, name: state(key), n: files[key] ?? 0, way: <button type="button" aria-label={`${t('auto.cutShow')}: ${state(key)}`} onClick={() => onShow({ state: key })}>{t('auto.cutShow')}</button> })),
    ...ASKED.map((key) => ({ key, name: t(`improve.${key}`), n: open[key], way: <Link to="/graph" search={{ view: 'links', review: key, source }} aria-label={`${t('turn.review')}: ${t(`improve.${key}`)}`}>{t('turn.review')}</Link> })),
    { key: 'facts', name: t('improve.facts'), n: open.facts, way: <Link to="/explorer/activity" search={{ review: true }} aria-label={`${t('turn.all')}: ${t('improve.facts')}`}>{t('turn.all')}</Link> },
  ].filter(({ n }) => n > 0);
  return (
    <Card title={t('turn.open')} hint={lines.length ? t('turn.openHint') : undefined}>
      {lines.length === 0 ? <p className="text-muted-foreground text-sm">{t('turn.nothingOpen')}</p>
        : <ul className="divide-y text-sm">{lines.map(({ key, name, n, way }) => <li key={key} className="flex items-center gap-3 py-1.5 first:pt-0 last:pb-0">
          <span className="min-w-0 flex-1">{name}</span><span className="font-medium tabular-nums">{number(n)}</span>
          <Button asChild size="sm" variant="ghost" className="-mr-2 h-8 px-2">{way}</Button>
        </li>)}</ul>}
    </Card>
  );
}
